package auth

import (
	"encoding/json"
	"strings"

	"yingce/backend/internal/kernel"
)

type libTVScriptData struct {
	OriginalStoryText string                        `json:"originalStoryText"`
	StyleDescription  string                        `json:"styleDescription"`
	Rows              []libTVScriptShot             `json:"rows"`
	Assets            map[string][]libTVScriptAsset `json:"assets"`
}

type libTVScriptAsset struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Description  string `json:"description"`
	LinkedNodeID string `json:"linkedNodeId"`
}

type libTVScriptAssetRef struct {
	AssetID string `json:"assetId"`
}

type libTVScriptShot struct {
	ID                 string                `json:"id"`
	ShotNumber         int                   `json:"shotNumber"`
	DurationSeconds    float64               `json:"durationSeconds"`
	PlotDescription    string                `json:"plotDescription"`
	Dialogue           string                `json:"dialogue"`
	Voiceover          string                `json:"voiceover"`
	Characters         []json.RawMessage     `json:"characters"`
	ShotSize           string                `json:"shotSize"`
	Emotion            string                `json:"emotion"`
	Lighting           string                `json:"lightingAndAtmosphere"`
	AudioEffects       string                `json:"audioEffects"`
	ImagePrompt        string                `json:"imageGenerationPrompt"`
	VideoPrompt        string                `json:"videoMotionPrompt"`
	ImageToVideoPrompt string                `json:"imageToVideoMotionPrompt"`
	SceneIDs           []string              `json:"sceneAssetIds"`
	PropIDs            []string              `json:"propAssetIds"`
	PlotRefs           []libTVScriptAssetRef `json:"plotDescriptionEntityRefs"`
	ImageRefs          []libTVScriptAssetRef `json:"finalImagePromptEntityRefs"`
	VideoRefs          []libTVScriptAssetRef `json:"finalVideoPromptEntityRefs"`
	Cinematics         struct {
		ShotSize string `json:"shotSize"`
		Lighting string `json:"lighting"`
		Movement string `json:"cameraMovement"`
	} `json:"cinematics"`
	DialogueLines []struct {
		Text    string `json:"text"`
		Speaker string `json:"speaker"`
	} `json:"dialogueLines"`
}

type libTVStoryboard struct {
	Rows             []libTVStoryboardRow `json:"rows"`
	ReferenceNodeIDs []string             `json:"referenceNodeIds"`
}

type libTVStoryboardRow struct {
	ID                    string                     `json:"id,omitempty"`
	ShotNumber            int                        `json:"shotNumber"`
	DurationSeconds       float64                    `json:"durationSeconds,omitempty"`
	PlotDescription       string                     `json:"plotDescription"`
	Dialogue              string                     `json:"dialogue"`
	ShotSize              string                     `json:"shotSize"`
	Emotion               string                     `json:"emotion"`
	LightingAndAtmosphere string                     `json:"lightingAndAtmosphere"`
	AudioEffects          string                     `json:"audioEffects"`
	Camera                string                     `json:"camera"`
	Motion                string                     `json:"motion"`
	ImageGenerationPrompt string                     `json:"imageGenerationPrompt"`
	VideoMotionPrompt     string                     `json:"videoMotionPrompt"`
	AssetBindings         []libTVStoryboardBinding   `json:"assetBindings"`
	Characters            []libTVStoryboardCharacter `json:"characters"`
}

type libTVStoryboardBinding struct {
	NodeID   string `json:"nodeId"`
	Role     string `json:"role"`
	Priority int    `json:"priority"`
}

type libTVStoryboardCharacter struct {
	CharacterName        string `json:"characterName"`
	CharacterDescription string `json:"characterDescription,omitempty"`
	CharacterImageNodeID string `json:"characterImageNodeId,omitempty"`
}

func adaptLibTVStoryboard(script libTVScriptData, mapping map[string]string) (*libTVStoryboard, int) {
	type asset struct {
		role string
		data libTVScriptAsset
	}
	assets := make(map[string]asset)
	characterIDs := make(map[string]string)
	for _, group := range []struct{ key, role string }{{"characters", "character"}, {"scenes", "environment"}, {"props", "prop"}} {
		for _, item := range script.Assets[group.key] {
			if item.ID != "" {
				assets[item.ID] = asset{role: group.role, data: item}
			}
			if group.role == "character" && item.ID != "" && item.Name != "" {
				characterIDs[item.Name] = item.ID
			}
		}
	}
	result := &libTVStoryboard{Rows: make([]libTVStoryboardRow, 0, len(script.Rows)), ReferenceNodeIDs: []string{}}
	seenNodes, missing := make(map[string]bool), make(map[string]bool)
	for index, raw := range script.Rows {
		row := libTVStoryboardRow{
			ID: raw.ID, ShotNumber: raw.ShotNumber, DurationSeconds: raw.DurationSeconds,
			PlotDescription: raw.PlotDescription, Dialogue: libTVShotDialogue(raw),
			ShotSize: kernel.FirstNonEmpty(raw.ShotSize, raw.Cinematics.ShotSize), Emotion: raw.Emotion,
			LightingAndAtmosphere: kernel.FirstNonEmpty(raw.Lighting, raw.Cinematics.Lighting), AudioEffects: raw.AudioEffects,
			Camera: raw.Cinematics.Movement, Motion: raw.ImageToVideoPrompt,
			ImageGenerationPrompt: raw.ImagePrompt, VideoMotionPrompt: kernel.FirstNonEmpty(raw.VideoPrompt, raw.ImageToVideoPrompt),
			AssetBindings: []libTVStoryboardBinding{}, Characters: []libTVStoryboardCharacter{},
		}
		if row.ShotNumber < 1 {
			row.ShotNumber = index + 1
		}
		ids := append(append([]string{}, raw.SceneIDs...), raw.PropIDs...)
		for _, refList := range [][]libTVScriptAssetRef{raw.PlotRefs, raw.ImageRefs, raw.VideoRefs} {
			for _, ref := range refList {
				ids = append(ids, ref.AssetID)
			}
		}
		for _, value := range raw.Characters {
			var name string
			if json.Unmarshal(value, &name) != nil {
				fields := mapFromAny(value)
				name = kernel.FirstNonEmpty(stringFromAny(fields["assetId"]), stringFromAny(fields["id"]), stringFromAny(fields["name"]))
			}
			if id := kernel.FirstNonEmpty(characterIDs[name], name); id != "" {
				if _, known := assets[id]; !known {
					row.Characters = append(row.Characters, libTVStoryboardCharacter{CharacterName: name})
				} else {
					ids = append(ids, id)
				}
			}
		}
		seenAssets := make(map[string]bool)
		for _, id := range ids {
			if id == "" || seenAssets[id] {
				continue
			}
			seenAssets[id] = true
			item := assets[id]
			nodeID := mapping[strings.TrimSpace(item.data.LinkedNodeID)]
			if item.role == "character" && item.data.Name != "" {
				row.Characters = append(row.Characters, libTVStoryboardCharacter{CharacterName: item.data.Name, CharacterDescription: item.data.Description, CharacterImageNodeID: nodeID})
			}
			if nodeID == "" {
				missing[id] = true
				continue
			}
			row.AssetBindings = append(row.AssetBindings, libTVStoryboardBinding{NodeID: nodeID, Role: item.role, Priority: len(row.AssetBindings) + 1})
			if !seenNodes[nodeID] {
				seenNodes[nodeID] = true
				result.ReferenceNodeIDs = append(result.ReferenceNodeIDs, nodeID)
			}
		}
		result.Rows = append(result.Rows, row)
	}
	return result, len(missing)
}

func libTVShotDialogue(shot libTVScriptShot) string {
	var structured []string
	for _, line := range shot.DialogueLines {
		if line.Text == "" {
			continue
		}
		text := line.Text
		if line.Speaker != "" {
			text = line.Speaker + "：" + text
		}
		structured = append(structured, text)
	}
	dialogue := kernel.FirstNonEmpty(shot.Dialogue, strings.Join(structured, "\n"))
	if shot.Voiceover != "" && !strings.Contains(dialogue, shot.Voiceover) {
		dialogue = strings.TrimSpace(dialogue + "\n" + shot.Voiceover)
	}
	return dialogue
}
