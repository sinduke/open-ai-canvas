package auth

import (
	"slices"
	"testing"
)

func TestLibTVImportGroupTextAndStoryboard(t *testing.T) {
	detail, err := libTVDetailFromMCPResult([]byte(`{
		"project":{"uuid":"project"},
		"nodes":[
			{"id":"group","position":{"x":100,"y":200},"measured":{"width":700,"height":550},"data":{"type":"group","name":"资产组"}},
			{"id":"character","parentId":"group","position":{"x":20,"y":30},"data":{"type":"image","url":["https://example.com/character.png"]}},
			{"id":"scene","parentId":"group","position":{"x":20,"y":180},"data":{"type":"image","url":["https://example.com/scene.png"]}},
			{"id":"text","position":{"x":400,"y":50},"data":{"type":"text","name":"脚本原文","content":["**正文**","第二段"]}},
			{"id":"script","position":{"x":300,"y":100},"data":{
				"type":"script-v2","title":"项目脚本","originalStoryText":"原文","styleDescription":"风格",
				"assets":{"characters":[{"id":"actor","name":"角色","linkedNodeId":"character"}],"scenes":[{"id":"room","linkedNodeId":"scene"}]},
				"rows":[{"id":"shot-1","shotNumber":1,"durationSeconds":12,"plotDescription":"镜头描述","sceneAssetIds":["room"],
					"finalVideoPromptEntityRefs":[{"assetId":"actor"}],"imageGenerationPrompt":"图片提示","videoMotionPrompt":"视频提示",
					"cinematics":{"cameraMovement":"推镜","shotSize":"近景","lighting":"侧光"},"dialogueLines":[{"text":"旁白"}]}]
			}}
		],
		"edges":[{"id":"text-to-script","source":"text","target":"script"},{"id":"character-to-script","source":"character","target":"script"}]
	}`), "project")
	if err != nil {
		t.Fatal(err)
	}
	result, err := adaptLibTVDetail(detail)
	if err != nil {
		t.Fatal(err)
	}
	if result.ImportedNodeCount != 5 || result.ImportedConnectionCount != 2 || result.PlaceholderNodeCount != 0 {
		t.Fatalf("unexpected counts: nodes=%d, edges=%d, placeholders=%d", result.ImportedNodeCount, result.ImportedConnectionCount, result.PlaceholderNodeCount)
	}
	group, actor, scene, text, script := result.Nodes[0], result.Nodes[1], result.Nodes[2], result.Nodes[3], result.Nodes[4]
	if group.Type != "frame" || actor.ParentID != group.ID || actor.X != 120 || actor.Y != 230 || scene.ParentID != group.ID || scene.Y != 380 {
		t.Fatalf("invalid group projection: %v, %v, %v", group, actor, scene)
	}
	if text.Title != "脚本原文" || text.Type != "text" || text.Content != "**正文**\n\n第二段" || text.MimeType != "" {
		t.Fatalf("invalid text projection: %v", text)
	}
	if script.Type != "script" || script.Title != "项目脚本" || script.Content != "原文" || script.Prompt != "风格" || script.Storyboard == nil || len(script.Storyboard.Rows) != 1 {
		t.Fatalf("invalid script projection: %v", script)
	}
	row := script.Storyboard.Rows[0]
	if row.DurationSeconds != 12 || row.Camera != "推镜" || row.Dialogue != "旁白" || row.VideoMotionPrompt != "视频提示" || row.ImageGenerationPrompt != "图片提示" {
		t.Fatalf("invalid storyboard row: %v", row)
	}
	if !slices.Equal(script.Storyboard.ReferenceNodeIDs, []string{scene.ID, actor.ID}) || len(row.Characters) != 1 || row.Characters[0].CharacterImageNodeID != actor.ID {
		t.Fatalf("asset references were not remapped: %v, %v", script.Storyboard.ReferenceNodeIDs, row.Characters)
	}
	want := []libTVStoryboardBinding{{NodeID: scene.ID, Role: "environment", Priority: 1}, {NodeID: actor.ID, Role: "character", Priority: 2}}
	if !slices.Equal(row.AssetBindings, want) || result.Connections[0].FromNodeID != text.ID || result.Connections[0].ToNodeID != script.ID {
		t.Fatalf("invalid storyboard assets or connections: %v, %v", row.AssetBindings, result.Connections)
	}
}
