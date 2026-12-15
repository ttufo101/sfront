// 入口坐标为WGS-84；has_coordinates区分合法的零坐标和未配置。
import type { DataPlaneNode, UpdateDataPlaneNodeRequest } from '@/lib/xrpc/admin-contract'

export function parseEntryCoordinates(latitude: string, longitude: string, schedulingStatus: string):
  | { ok: true; has_coordinates: boolean; latitude: number; longitude: number }
  | { ok: false; error: string } {
  const lat = latitude.trim()
  const lon = longitude.trim()
  if (!lat && !lon) {
    return schedulingStatus === 'active'
      ? { ok: false, error: '已上架入口必须填写纬度和经度。' }
      : { ok: true, has_coordinates: false, latitude: 0, longitude: 0 }
  }
  if (!lat || !lon) return { ok: false, error: '纬度和经度必须同时填写，或同时留空。' }
  const latitudeValue = Number(lat)
  const longitudeValue = Number(lon)
  if (!Number.isFinite(latitudeValue) || latitudeValue < -90 || latitudeValue > 90) {
    return { ok: false, error: '纬度必须是 -90 到 90 之间的数字。' }
  }
  if (!Number.isFinite(longitudeValue) || longitudeValue < -180 || longitudeValue > 180) {
    return { ok: false, error: '经度必须是 -180 到 180 之间的数字。' }
  }
  return { ok: true, has_coordinates: true, latitude: latitudeValue, longitude: longitudeValue }
}

// 后端Update是全量更新；编辑、上下架和启停都必须保留位置及坐标标记。
export function buildEntryNodeUpdate(node: DataPlaneNode, patch: Partial<Omit<UpdateDataPlaneNodeRequest, 'node_id'>> = {}): UpdateDataPlaneNodeRequest {
  return {
    node_id: node.node_id,
    display_name: node.display_name,
    enabled: node.enabled,
    advertise_host: node.advertise_host ?? '',
    scheduling_status: node.scheduling_status ?? 'disabled',
    location_name: node.location_name ?? '',
    has_coordinates: node.has_coordinates ?? false,
    latitude: node.has_coordinates ? node.latitude ?? 0 : 0,
    longitude: node.has_coordinates ? node.longitude ?? 0 : 0,
    ...patch,
  }
}
