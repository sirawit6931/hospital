package handlers

import (
	"testing"
)

func TestCollectMap3DNodeSyncUsesMainBlocks(t *testing.T) {
	mainNodeID := uint(12)
	wingNodeID := uint(12)
	standaloneNodeID := uint(25)
	hiddenNodeID := uint(31)

	updates, err := collectMap3DNodeSync(Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"building-main": {
				ID:           "building-main",
				Name:         "Main building",
				CenterLat:    17.16,
				CenterLng:    104.15,
				LinkedNodeID: &mainNodeID,
			},
			"hidden-building": {
				ID:           "hidden-building",
				CenterLat:    17.17,
				CenterLng:    104.16,
				Hidden:       true,
				LinkedNodeID: &hiddenNodeID,
			},
		},
		CustomParts: []Custom3DPart{
			{
				ID:           "wing",
				IsWing:       true,
				CenterLat:    17.18,
				CenterLng:    104.17,
				LinkedNodeID: &wingNodeID,
			},
			{
				ID:           "standalone",
				Name:         "New building",
				CenterLat:    17.19,
				CenterLng:    104.18,
				LinkedNodeID: &standaloneNodeID,
			},
		},
	})
	if err != nil {
		t.Fatalf("collectMap3DNodeSync returned error: %v", err)
	}

	if len(updates) != 2 {
		t.Fatalf("expected 2 node updates, got %d", len(updates))
	}
	if updates[0].NodeID != 12 || updates[0].Lat != 17.16 || updates[0].Lng != 104.15 {
		t.Fatalf("unexpected main building update: %+v", updates[0])
	}
	if updates[1].NodeID != 25 || updates[1].Name != "New building" {
		t.Fatalf("unexpected standalone building update: %+v", updates[1])
	}
}

func TestCollectMap3DNodeSyncRejectsInvalidLinkedCoordinates(t *testing.T) {
	nodeID := uint(12)
	_, err := collectMap3DNodeSync(Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"building-main": {
				ID:           "building-main",
				CenterLat:    91,
				CenterLng:    104.15,
				LinkedNodeID: &nodeID,
			},
		},
	})
	if err == nil {
		t.Fatal("expected invalid coordinates to be rejected")
	}
}

func TestCollectMap3DNodeCreatesForUnlinkedBuildings(t *testing.T) {
	linkedNodeID := uint(44)
	payload := Map3DOverridesPayload{
		Overrides: map[string]Building3DOverride{
			"new-base-building": {
				ID:        "new-base-building",
				Name:      "Main building",
				CenterLat: 17.16,
				CenterLng: 104.15,
			},
			"hidden-building": {
				ID:        "hidden-building",
				CenterLat: 17.17,
				CenterLng: 104.16,
				Hidden:    true,
			},
			"linked-building": {
				ID:           "linked-building",
				CenterLat:    17.18,
				CenterLng:    104.17,
				LinkedNodeID: &linkedNodeID,
			},
		},
		CustomParts: []Custom3DPart{
			{
				ID:        "new-custom-building",
				Name:      "New building",
				CenterLat: 17.19,
				CenterLng: 104.18,
			},
			{
				ID:        "wing",
				IsWing:    true,
				CenterLat: 17.20,
				CenterLng: 104.19,
			},
		},
	}
	creates, err := collectMap3DNodeCreates(payload)
	if err != nil {
		t.Fatalf("collectMap3DNodeCreates returned error: %v", err)
	}

	if len(creates) != 2 {
		t.Fatalf("expected 2 new building records, got %d", len(creates))
	}
	if creates[0].OverrideID != "new-base-building" || creates[0].Name != "Main building" {
		t.Fatalf("unexpected base model creation: %+v", creates[0])
	}
	if !creates[1].IsCustomPart || creates[1].CustomPartIndex != 0 ||
		creates[1].Name != "New building" {
		t.Fatalf("unexpected custom model creation: %+v", creates[1])
	}

	payload.Overrides["new-base-building"] = Building3DOverride{
		ID:           "new-base-building",
		Name:         "Main building",
		CenterLat:    17.16,
		CenterLng:    104.15,
		LinkedNodeID: &linkedNodeID,
	}
	payload.CustomParts[0].LinkedNodeID = &linkedNodeID
	creates, err = collectMap3DNodeCreates(payload)
	if err != nil {
		t.Fatalf("collectMap3DNodeCreates returned error on linked models: %v", err)
	}
	if len(creates) != 0 {
		t.Fatalf("expected no duplicate building records after linking, got %d", len(creates))
	}
}
