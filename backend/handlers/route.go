package handlers

import (
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
	"hospital-nav-backend/services"
)

const walkingSpeedMetersPerMin = 80.0

type RouteEdgeSummary struct {
	ID                   uint    `json:"id"`
	FromNode             uint    `json:"from_node"`
	ToNode               uint    `json:"to_node"`
	DistanceM            float64 `json:"distance_m"`
	Instruction          string  `json:"instruction"`
	IsWheelchairFriendly bool    `json:"is_wheelchair_friendly"`
	IsCovered            bool    `json:"is_covered"`
	IsIndoorPassthrough  bool    `json:"is_indoor_passthrough"`
}

type ClosedEdgeNotice struct {
	ID            uint   `json:"id"`
	FromNode      uint   `json:"from_node"`
	ToNode        uint   `json:"to_node"`
	ClosureReason string `json:"closure_reason"`
}

type RouteNodeSummary struct {
	ID             uint    `json:"id"`
	Name           string  `json:"name"`
	Lat            float64 `json:"lat"`
	Lng            float64 `json:"lng"`
	IsBuilding     bool    `json:"is_building"`
	NodeType       string  `json:"node_type"`
	Floor          string  `json:"floor"`
	BuildingNodeID *uint   `json:"building_node_id"`
}

type SnappedStartInfo struct {
	Lat               float64 `json:"lat"`
	Lng               float64 `json:"lng"`
	UserLat           float64 `json:"user_lat"`
	UserLng           float64 `json:"user_lng"`
	DistanceFromUserM float64 `json:"distance_from_user_m"`
	EdgeID            uint    `json:"edge_id"`
	IsOffPath         bool    `json:"is_off_path"`
}

// projectPointToSegmentMeters projects point (pLat, pLng) orthogonally onto segment A->B
// using a local tangent-plane metric approximation around (pLat, pLng).
func projectPointToSegmentMeters(
	pLat, pLng, aLat, aLng, bLat, bLng float64,
) (snapLat, snapLng, distFromUserM, distToAM, distToBM float64) {
	const metersPerDegLat = 111320.0
	metersPerDegLng := metersPerDegLat * math.Cos(pLat*math.Pi/180.0)
	if metersPerDegLng < 1.0 {
		metersPerDegLng = 1.0
	}

	ax := (aLng - pLng) * metersPerDegLng
	ay := (aLat - pLat) * metersPerDegLat
	bx := (bLng - pLng) * metersPerDegLng
	by := (bLat - pLat) * metersPerDegLat

	abx := bx - ax
	aby := by - ay
	lenSq := abx*abx + aby*aby

	t := 0.0
	if lenSq > 1e-9 {
		t = ((-ax)*abx + (-ay)*aby) / lenSq
		if t < 0 {
			t = 0
		} else if t > 1 {
			t = 1
		}
	}

	sx := ax + t*abx
	sy := ay + t*aby

	snapLat = aLat + t*(bLat-aLat)
	snapLng = aLng + t*(bLng-aLng)
	distFromUserM = math.Hypot(sx, sy)
	distToAM = math.Hypot(sx-ax, sy-ay)
	distToBM = math.Hypot(sx-bx, sy-by)
	return
}

func makeUndirectedEdgeKey(a, b uint) [2]uint {
	if a < b {
		return [2]uint{a, b}
	}
	return [2]uint{b, a}
}

// GetRoute calculates the shortest walking route from the user's current GPS position
// (or an explicit start_node_id from a QR code) to target_node_id.
// Query params: target_node_id, and either start_node_id or (lat, lng)
func GetRoute(c *gin.Context) {
	latStr := c.Query("lat")
	lngStr := c.Query("lng")
	startIDStr := c.Query("start_node_id")
	targetIDStr := c.Query("target_node_id")

	if targetIDStr == "" || (startIDStr == "" && (latStr == "" || lngStr == "")) {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Query parameter target_node_id and either start_node_id or (lat, lng) are required",
		})
		return
	}

	targetNodeID64, err := strconv.ParseUint(targetIDStr, 10, 64)
	if err != nil || targetNodeID64 == 0 {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid target_node_id parameter",
		})
		return
	}
	targetNodeID := uint(targetNodeID64)

	// 0. Resolve active Live version (or admin ?preview_version_id=ID).
	versionID, verErr := ResolveRequestedVersionID(c, "preview_version_id", "version_id")
	if verErr != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": verErr.Error(),
		})
		return
	}

	// 1. Fetch the target building/node with its departments within the resolved version.
	var targetNode models.MapNode
	if err := config.DB.Preload("Departments", func(db *gorm.DB) *gorm.DB {
		return db.Order("floor ASC, name ASC")
	}).Where("id = ? AND version_id = ?", targetNodeID, versionID).First(&targetNode).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "ไม่พบอาคารหรือจุดปลายทางที่ระบุในระบบ",
			})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to fetch target building",
		})
		return
	}

	// 2. Load all edges of this version FIRST so GPS start-node resolution only picks
	// a node connected to active walkways (never an orphan/unlinked node).
	var allEdges []models.MapEdge
	if err := config.DB.Where("version_id = ?", versionID).Find(&allEdges).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to load map edges",
		})
		return
	}

	activeEdges := make([]models.MapEdge, 0, len(allEdges))
	closedNotices := make([]ClosedEdgeNotice, 0)
	connectedNodeSet := make(map[uint]bool)
	for _, edge := range allEdges {
		if edge.IsActive {
			activeEdges = append(activeEdges, edge)
			connectedNodeSet[edge.FromNode] = true
			connectedNodeSet[edge.ToNode] = true
		} else if reason := strings.TrimSpace(edge.ClosureReason); reason != "" {
			closedNotices = append(closedNotices, ClosedEdgeNotice{
				ID:            edge.ID,
				FromNode:      edge.FromNode,
				ToNode:        edge.ToNode,
				ClosureReason: reason,
			})
		}
	}
	connectedNodeIDs := make([]uint, 0, len(connectedNodeSet))
	for id := range connectedNodeSet {
		connectedNodeIDs = append(connectedNodeIDs, id)
	}

	// 3. Resolve starting point: explicit start_node_id (QR code) OR Point-to-Segment Snap-to-Graph from (lat, lng).
	var startNode models.MapNode
	var snappedStart *SnappedStartInfo
	var connectorPath [][2]float64
	var snappedEdge *models.MapEdge
	var snapDistToStartM float64

	var nodeIDs []uint
	var totalDistance float64
	var found bool

	if startIDStr != "" {
		startID64, err := strconv.ParseUint(startIDStr, 10, 64)
		if err != nil || startID64 == 0 {
			c.JSON(http.StatusBadRequest, gin.H{
				"error": "Invalid start_node_id parameter",
			})
			return
		}
		if err := config.DB.Where("id = ? AND version_id = ?", uint(startID64), versionID).First(&startNode).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				c.JSON(http.StatusNotFound, gin.H{
					"error": "ไม่พบจุดเริ่มต้นที่ระบุในระบบ",
				})
				return
			}
			c.JSON(http.StatusInternalServerError, gin.H{
				"error": "Failed to fetch starting node",
			})
			return
		}
		nodeIDs, totalDistance, found = services.FindShortestPath(activeEdges, startNode.ID, targetNode.ID)
	} else {
		lat, err := strconv.ParseFloat(latStr, 64)
		if err != nil || math.IsNaN(lat) || math.IsInf(lat, 0) {
			c.JSON(http.StatusBadRequest, gin.H{
				"error": "Invalid lat parameter",
			})
			return
		}

		lng, err := strconv.ParseFloat(lngStr, 64)
		if err != nil || math.IsNaN(lng) || math.IsInf(lng, 0) {
			c.JSON(http.StatusBadRequest, gin.H{
				"error": "Invalid lng parameter",
			})
			return
		}

		if !validateCoordinates(lat, lng) {
			c.JSON(http.StatusBadRequest, gin.H{
				"error": "Coordinates out of range: lat must be [-90, 90] and lng must be [-180, 180]",
			})
			return
		}

		// Point-to-Segment Snap-to-Graph: project user GPS orthogonally onto the closest active custom edge
		// so off-path users connect smoothly to the nearest point on admin-drawn walkways without backtracking.
		if len(activeEdges) > 0 && len(connectedNodeIDs) > 0 {
			var connectedNodes []models.MapNode
			if err := config.DB.Where("version_id = ? AND id IN ?", versionID, connectedNodeIDs).Find(&connectedNodes).Error; err == nil && len(connectedNodes) > 0 {
				connNodeMap := make(map[uint]models.MapNode, len(connectedNodes))
				for _, n := range connectedNodes {
					connNodeMap[n.ID] = n
				}

				bestDistFromUser := math.Inf(1)
				var bestEdge models.MapEdge
				var bestSnapLat, bestSnapLng, bestDistToA, bestDistToB float64
				hasBestEdge := false

				for _, edge := range activeEdges {
					a, okA := connNodeMap[edge.FromNode]
					b, okB := connNodeMap[edge.ToNode]
					if !okA || !okB {
						continue
					}
					sLat, sLng, dUser, dA, dB := projectPointToSegmentMeters(lat, lng, a.Lat, a.Lng, b.Lat, b.Lng)
					if dUser < bestDistFromUser {
						bestDistFromUser = dUser
						bestEdge = edge
						bestSnapLat = sLat
						bestSnapLng = sLng
						bestDistToA = dA
						bestDistToB = dB
						hasBestEdge = true
					}
				}

				if hasBestEdge {
					pathA, distA, okA := services.FindShortestPath(activeEdges, bestEdge.FromNode, targetNode.ID)
					pathB, distB, okB := services.FindShortestPath(activeEdges, bestEdge.ToNode, targetNode.ID)

					totalA := bestDistToA + distA
					totalB := bestDistToB + distB

					if okA && (!okB || totalA <= totalB) {
						startNode = connNodeMap[bestEdge.FromNode]
						nodeIDs = pathA
						totalDistance = distA
						snapDistToStartM = bestDistToA
						found = true
					} else if okB {
						startNode = connNodeMap[bestEdge.ToNode]
						nodeIDs = pathB
						totalDistance = distB
						snapDistToStartM = bestDistToB
						found = true
					}

					if found {
						edgeCopy := bestEdge
						snappedEdge = &edgeCopy
						roundedUserDist := math.Round(bestDistFromUser*10) / 10
						snappedStart = &SnappedStartInfo{
							Lat:               bestSnapLat,
							Lng:               bestSnapLng,
							UserLat:           lat,
							UserLng:           lng,
							DistanceFromUserM: roundedUserDist,
							EdgeID:            bestEdge.ID,
							IsOffPath:         bestDistFromUser >= 8.0,
						}
						// Include segment distance from snap point to chosen endpoint (plus off-path walk if >= 5m)
						totalDistance += snapDistToStartM
						if bestDistFromUser >= 5.0 {
							connectorPath = [][2]float64{
								{lat, lng},
								{bestSnapLat, bestSnapLng},
							}
							totalDistance += bestDistFromUser
						}
					}
				}
			}
		}

		// Fallback to nearest connected node via PostGIS if no reachable segment was found
		if !found {
			var nearestResult *gorm.DB
			if len(connectedNodeIDs) > 0 {
				nearestResult = config.DB.Raw(`
					SELECT id, version_id, name, is_building, node_type, floor, building_node_id, keywords, indoor_guide, image_url, lat, lng, created_at
					FROM map_nodes
					WHERE version_id = ? AND id IN ?
					ORDER BY geom <-> ST_SetSRID(ST_MakePoint(?, ?), 4326)
					LIMIT 1
				`, versionID, connectedNodeIDs, lng, lat).Scan(&startNode)
			} else {
				nearestResult = config.DB.Raw(`
					SELECT id, version_id, name, is_building, node_type, floor, building_node_id, keywords, indoor_guide, image_url, lat, lng, created_at
					FROM map_nodes
					WHERE version_id = ?
					ORDER BY geom <-> ST_SetSRID(ST_MakePoint(?, ?), 4326)
					LIMIT 1
				`, versionID, lng, lat).Scan(&startNode)
			}
			if nearestResult.Error != nil {
				c.JSON(http.StatusInternalServerError, gin.H{
					"error": "Failed to find nearest starting node",
				})
				return
			}
			if nearestResult.RowsAffected == 0 || startNode.ID == 0 {
				c.JSON(http.StatusNotFound, gin.H{
					"error": "ยังไม่มีข้อมูลจุดนำทางในแผนที่",
				})
				return
			}
			nodeIDs, totalDistance, found = services.FindShortestPath(activeEdges, startNode.ID, targetNode.ID)
		}
	}

	// 4. Return descriptive error if no valid path exists.
	if !found || len(nodeIDs) == 0 {
		errMsg := "ไม่สามารถค้นหาเส้นทางไปยังปลายทางได้ เนื่องจากยังไม่มีเส้นทางเชื่อมถึงหรือเส้นทางปิดปรับปรุงชั่วคราว"
		if len(closedNotices) > 0 {
			reasons := make([]string, 0, len(closedNotices))
			seen := make(map[string]bool)
			for _, n := range closedNotices {
				if !seen[n.ClosureReason] {
					seen[n.ClosureReason] = true
					reasons = append(reasons, n.ClosureReason)
				}
			}
			errMsg = errMsg + " (" + strings.Join(reasons, ", ") + ")"
		}
		c.JSON(http.StatusNotFound, gin.H{
			"error":          errMsg,
			"closed_notices": closedNotices,
		})
		return
	}

	// 5. Collect traversed edge metadata (covered walkways, indoor passthrough, wheelchair accessibility).
	edgeByPair := make(map[[2]uint]models.MapEdge, len(activeEdges))
	for _, edge := range activeEdges {
		key := makeUndirectedEdgeKey(edge.FromNode, edge.ToNode)
		if existing, exists := edgeByPair[key]; !exists || edge.DistanceM < existing.DistanceM {
			edgeByPair[key] = edge
		}
	}

	routeEdges := make([]RouteEdgeSummary, 0, max(0, len(nodeIDs)-1))
	isWheelchairFriendly := true
	hasCoveredWalkway := false
	hasIndoorPassthrough := false

	if snappedEdge != nil && snapDistToStartM > 1.5 {
		if !snappedEdge.IsWheelchairFriendly {
			isWheelchairFriendly = false
		}
		if snappedEdge.IsCovered {
			hasCoveredWalkway = true
		}
		if snappedEdge.IsIndoorPassthrough {
			hasIndoorPassthrough = true
		}
	}

	for i := 0; i < len(nodeIDs)-1; i++ {
		u := nodeIDs[i]
		v := nodeIDs[i+1]
		if edge, ok := edgeByPair[makeUndirectedEdgeKey(u, v)]; ok {
			if !edge.IsWheelchairFriendly {
				isWheelchairFriendly = false
			}
			if edge.IsCovered {
				hasCoveredWalkway = true
			}
			if edge.IsIndoorPassthrough {
				hasIndoorPassthrough = true
			}
			routeEdges = append(routeEdges, RouteEdgeSummary{
				ID:                   edge.ID,
				FromNode:             u,
				ToNode:               v,
				DistanceM:            math.Round(edge.DistanceM*100) / 100,
				Instruction:          edge.Instruction,
				IsWheelchairFriendly: edge.IsWheelchairFriendly,
				IsCovered:            edge.IsCovered,
				IsIndoorPassthrough:  edge.IsIndoorPassthrough,
			})
		}
	}

	// 6. Fetch node coordinates for all nodes in the path.
	var pathNodes []models.MapNode
	if err := config.DB.Where("version_id = ? AND id IN ?", versionID, nodeIDs).Find(&pathNodes).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to resolve route node coordinates",
		})
		return
	}

	nodeLookup := make(map[uint]models.MapNode, len(pathNodes))
	for _, n := range pathNodes {
		nodeLookup[n.ID] = n
	}

	pathCoords := make([][2]float64, 0, len(nodeIDs)+1)
	if snappedStart != nil && snapDistToStartM > 1.5 {
		pathCoords = append(pathCoords, [2]float64{snappedStart.Lat, snappedStart.Lng})
	}
	routeNodes := make([]RouteNodeSummary, 0, len(nodeIDs))
	for _, id := range nodeIDs {
		node, ok := nodeLookup[id]
		if !ok {
			continue
		}
		pathCoords = append(pathCoords, [2]float64{node.Lat, node.Lng})
		routeNodes = append(routeNodes, RouteNodeSummary{
			ID:             node.ID,
			Name:           node.Name,
			Lat:            node.Lat,
			Lng:            node.Lng,
			IsBuilding:     node.IsBuilding,
			NodeType:       node.NodeType,
			Floor:          node.Floor,
			BuildingNodeID: node.BuildingNodeID,
		})
	}

	roundedDistance := math.Round(totalDistance*100) / 100
	estimatedWalkMin := math.Round((totalDistance/walkingSpeedMetersPerMin)*100) / 100

	resp := gin.H{
		"path":                   pathCoords,
		"route_nodes":            routeNodes,
		"total_distance_m":       roundedDistance,
		"estimated_walk_min":     estimatedWalkMin,
		"target_building":        targetNode,
		"start_node":             startNode,
		"is_wheelchair_friendly": isWheelchairFriendly,
		"has_covered_walkway":    hasCoveredWalkway,
		"has_indoor_passthrough": hasIndoorPassthrough,
		"route_edges":            routeEdges,
		"closed_notices":         closedNotices,
	}
	if snappedStart != nil {
		resp["snapped_start"] = snappedStart
	}
	if len(connectorPath) >= 2 {
		resp["connector_path"] = connectorPath
	}

	c.JSON(http.StatusOK, resp)
}
