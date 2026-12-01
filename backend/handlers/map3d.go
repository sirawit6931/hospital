package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sync"

	"github.com/gin-gonic/gin"
)

const map3DOverridesFile = "uploads/custom_3d_overrides.json"

var map3DMu sync.RWMutex

// Building3DOverride represents admin customizations to an existing 3D building footprint.
type Building3DOverride struct {
	ID           string       `json:"id"`
	Name         string       `json:"name,omitempty"`
	ShortName    string       `json:"short_name,omitempty"`
	CenterLat    float64      `json:"center_lat"`
	CenterLng    float64      `json:"center_lng"`
	WidthM       float64      `json:"width_m"`
	DepthM       float64      `json:"depth_m"`
	AngleDeg     float64      `json:"angle_deg"`
	Height       float64      `json:"height"`
	BaseHeight   float64      `json:"base_height"`
	Color        string       `json:"color"`
	Hidden       bool         `json:"hidden,omitempty"`
	LinkedNodeID *uint        `json:"linked_node_id,omitempty"`
	ScaleX       *float64     `json:"scale_x,omitempty"`
	ScaleY       *float64     `json:"scale_y,omitempty"`
	PolygonRing  [][2]float64 `json:"polygon_ring,omitempty"`
}

// Custom3DPart represents an admin-created extruded 3D wing or standalone custom building box.
type Custom3DPart struct {
	ID           string       `json:"id"`
	ParentID     string       `json:"parent_id,omitempty"`
	Name         string       `json:"name"`
	ShortName    string       `json:"short_name"`
	IsWing       bool         `json:"is_wing"`
	CenterLat    float64      `json:"center_lat"`
	CenterLng    float64      `json:"center_lng"`
	WidthM       float64      `json:"width_m"`
	DepthM       float64      `json:"depth_m"`
	AngleDeg     float64      `json:"angle_deg"`
	Height       float64      `json:"height"`
	BaseHeight   float64      `json:"base_height"`
	Color        string       `json:"color"`
	LinkedNodeID *uint        `json:"linked_node_id,omitempty"`
	PolygonRing  [][2]float64 `json:"polygon_ring,omitempty"`
}

// CustomMapElement represents an admin-placed campus element: parking, green lawn,
// water pond, covered walkway canopy, 3D tree, or freeform text label.
type CustomMapElement struct {
	ID          string       `json:"id"`
	Kind        string       `json:"kind"` // parking | green | water | walkway | tree | label
	Name        string       `json:"name"`
	CenterLat   float64      `json:"center_lat"`
	CenterLng   float64      `json:"center_lng"`
	WidthM      float64      `json:"width_m,omitempty"`
	DepthM      float64      `json:"depth_m,omitempty"`
	AngleDeg    float64      `json:"angle_deg,omitempty"`
	RadiusM     float64      `json:"radius_m,omitempty"`
	Height      float64      `json:"height,omitempty"`
	BaseHeight  float64      `json:"base_height,omitempty"`
	Color       string       `json:"color,omitempty"`
	PolygonRing [][2]float64 `json:"polygon_ring,omitempty"`
}

// WalkwayLineOverride represents an edited or newly drawn covered walkway (orange corridor) polyline.
type WalkwayLineOverride struct {
	ID          string       `json:"id"`
	Name        string       `json:"name"`
	WidthM      float64      `json:"width_m,omitempty"`
	Coordinates [][2]float64 `json:"coordinates"` // [lng, lat] pairs
}

// Map3DOverridesPayload stores all admin 3D building edits, added wings, campus elements, and walkway lines.
type Map3DOverridesPayload struct {
	Overrides            map[string]Building3DOverride `json:"overrides"`
	CustomParts          []Custom3DPart                `json:"custom_parts"`
	CustomElements       []CustomMapElement            `json:"custom_elements,omitempty"`
	HiddenElementIDs     []string                      `json:"hidden_element_ids,omitempty"`
	WalkwayLines         []WalkwayLineOverride         `json:"walkway_lines,omitempty"`
	HiddenWalkwayLineIDs []string                      `json:"hidden_walkway_line_ids,omitempty"`
}

func defaultMap3DPayload() Map3DOverridesPayload {
	return Map3DOverridesPayload{
		Overrides:            map[string]Building3DOverride{},
		CustomParts:          []Custom3DPart{},
		CustomElements:       []CustomMapElement{},
		HiddenElementIDs:     []string{},
		WalkwayLines:         []WalkwayLineOverride{},
		HiddenWalkwayLineIDs: []string{},
	}
}

func map3DVersionFilePath(versionID uint) string {
	return fmt.Sprintf("uploads/custom_3d_overrides_v%d.json", versionID)
}

func readMap3DPayloadUnlocked(versionID uint) (Map3DOverridesPayload, error) {
	paths := []string{map3DVersionFilePath(versionID)}
	if liveID, err := ResolveLiveVersionID(); err == nil && liveID == versionID {
		paths = append(paths, map3DOverridesFile)
	}

	for _, p := range paths {
		data, err := os.ReadFile(p)
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return defaultMap3DPayload(), err
		}
		var payload Map3DOverridesPayload
		if err := json.Unmarshal(data, &payload); err != nil {
			return defaultMap3DPayload(), nil
		}
		if payload.Overrides == nil {
			payload.Overrides = map[string]Building3DOverride{}
		}
		if payload.CustomParts == nil {
			payload.CustomParts = []Custom3DPart{}
		}
		if payload.CustomElements == nil {
			payload.CustomElements = []CustomMapElement{}
		}
		if payload.HiddenElementIDs == nil {
			payload.HiddenElementIDs = []string{}
		}
		if payload.WalkwayLines == nil {
			payload.WalkwayLines = []WalkwayLineOverride{}
		}
		if payload.HiddenWalkwayLineIDs == nil {
			payload.HiddenWalkwayLineIDs = []string{}
		}
		return payload, nil
	}

	return defaultMap3DPayload(), nil
}

func writeMap3DPayloadUnlocked(filePath string, payload Map3DOverridesPayload) error {
	if err := os.MkdirAll(filepath.Dir(filePath), 0o755); err != nil {
		return err
	}
	encoded, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return err
	}
	tmpPath := filePath + ".tmp"
	if err := os.WriteFile(tmpPath, encoded, 0o644); err != nil {
		return err
	}
	return os.Rename(tmpPath, filePath)
}

// cloneMap3DOverridesFile deep-copies 3D overrides from srcVersionID to dstVersionID
// and remaps any linked_node_id using oldToNewNodeID.
func cloneMap3DOverridesFile(srcVersionID, dstVersionID uint, oldToNewNodeID map[uint]uint) error {
	map3DMu.Lock()
	defer map3DMu.Unlock()

	payload, err := readMap3DPayloadUnlocked(srcVersionID)
	if err != nil {
		return err
	}

	clonedOverrides := make(map[string]Building3DOverride, len(payload.Overrides))
	for k, ov := range payload.Overrides {
		if ov.LinkedNodeID != nil {
			if mapped, ok := oldToNewNodeID[*ov.LinkedNodeID]; ok {
				m := mapped
				ov.LinkedNodeID = &m
			} else {
				ov.LinkedNodeID = nil
			}
		}
		clonedOverrides[k] = ov
	}

	clonedParts := make([]Custom3DPart, len(payload.CustomParts))
	for i, part := range payload.CustomParts {
		if part.LinkedNodeID != nil {
			if mapped, ok := oldToNewNodeID[*part.LinkedNodeID]; ok {
				m := mapped
				part.LinkedNodeID = &m
			} else {
				part.LinkedNodeID = nil
			}
		}
		clonedParts[i] = part
	}

	return writeMap3DPayloadUnlocked(map3DVersionFilePath(dstVersionID), Map3DOverridesPayload{
		Overrides:            clonedOverrides,
		CustomParts:          clonedParts,
		CustomElements:       payload.CustomElements,
		HiddenElementIDs:     payload.HiddenElementIDs,
		WalkwayLines:         payload.WalkwayLines,
		HiddenWalkwayLineIDs: payload.HiddenWalkwayLineIDs,
	})
}

// syncLiveMap3DLegacyFile keeps uploads/custom_3d_overrides.json aligned with the current Live version.
func syncLiveMap3DLegacyFile(liveVersionID uint) {
	map3DMu.Lock()
	defer map3DMu.Unlock()

	if payload, err := readMap3DPayloadUnlocked(liveVersionID); err == nil {
		_ = writeMap3DPayloadUnlocked(map3DOverridesFile, payload)
	}
}

// GetMap3DOverrides returns saved 3D model customizations for the requested version_id / preview_version_id,
// defaulting to the current Live version for public users.
func GetMap3DOverrides(c *gin.Context) {
	versionID, err := ResolveRequestedVersionID(c, "version_id", "preview_version_id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	map3DMu.RLock()
	payload, readErr := readMap3DPayloadUnlocked(versionID)
	map3DMu.RUnlock()

	if readErr != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถอ่านข้อมูลการปรับแต่งโมเดล 3D ได้"})
		return
	}

	c.JSON(http.StatusOK, payload)
}

// SaveMap3DOverrides persists admin 3D building customizations & custom extruded wings
// scoped to the specified ?version_id=... (defaults to Live version if omitted).
func SaveMap3DOverrides(c *gin.Context) {
	versionID, err := ResolveRequestedVersionID(c, "version_id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var payload Map3DOverridesPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "รูปแบบข้อมูลโมเดล 3D ไม่ถูกต้อง"})
		return
	}

	if payload.Overrides == nil {
		payload.Overrides = map[string]Building3DOverride{}
	}
	if payload.CustomParts == nil {
		payload.CustomParts = []Custom3DPart{}
	}
	if payload.CustomElements == nil {
		payload.CustomElements = []CustomMapElement{}
	}
	if payload.HiddenElementIDs == nil {
		payload.HiddenElementIDs = []string{}
	}
	if payload.WalkwayLines == nil {
		payload.WalkwayLines = []WalkwayLineOverride{}
	}
	if payload.HiddenWalkwayLineIDs == nil {
		payload.HiddenWalkwayLineIDs = []string{}
	}

	map3DMu.Lock()
	writeErr := writeMap3DPayloadUnlocked(map3DVersionFilePath(versionID), payload)
	if writeErr == nil {
		if liveID, liveErr := ResolveLiveVersionID(); liveErr == nil && liveID == versionID {
			_ = writeMap3DPayloadUnlocked(map3DOverridesFile, payload)
		}
	}
	map3DMu.Unlock()

	if writeErr != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "ไม่สามารถบันทึกข้อมูลโมเดล 3D ได้"})
		return
	}

	c.JSON(http.StatusOK, payload)
}
