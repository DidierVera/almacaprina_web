// Shipping fee based on road km from the origin point.

const EARTH_RADIUS_KM = 6371;

export function haversineKm(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/**
 * Driving distance via OSRM (free public service, fine for low volume).
 * If it fails or times out, returns an estimate (straight line × roadFactor) flagged `estimated`.
 */
export async function roadKm(origin, dest, { roadFactor = 1.35, timeoutMs = 6000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${dest.lng},${dest.lat}?overview=false`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`OSRM ${res.status}`);
    const data = await res.json();
    const meters = data.routes?.[0]?.distance;
    if (typeof meters !== 'number') throw new Error('No route');
    return { km: meters / 1000, estimated: false };
  } catch {
    return { km: haversineKm(origin, dest) * roadFactor, estimated: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Starting points deliveries are measured from. Older settings only have `origin`,
 * which then acts as the single hub.
 * @returns {Array<{label:string, lat:number, lng:number, surcharge:number}>}
 */
export function hubsOf(shipping) {
  const list = shipping.hubs?.length ? shipping.hubs : [shipping.origin];
  return list.map((h) => ({ label: h.label ?? '', lat: Number(h.lat), lng: Number(h.lng), surcharge: Number(h.surcharge) || 0 }));
}

/** The hub closest (in a straight line) to `point`. The server picks the same way. */
export function nearestHub(point, shipping) {
  return hubsOf(shipping).reduce((best, hub) => (haversineKm(hub, point) < haversineKm(best, point) ? hub : best));
}

/**
 * Routes per day (settings.routes): each has its own starting point (a hub of settings.shipping, by label),
 * its own delivery days and its own coverage in km. Returns them with the hub resolved
 * (`hub.maxKm` = the route's coverage); routes pointing to a hub that no longer exists are skipped.
 * An empty list means the shop still works with the general calendar.
 */
export function routesOf(config) {
  const hubs = hubsOf(config.shipping);
  return (Array.isArray(config.routes) ? config.routes : []).flatMap((route) => {
    const hub = hubs.find((x) => x.label === route.hub);
    if (!hub) return [];
    return [{ ...route, hub: { ...hub, maxKm: Number(route.maxKm) > 0 ? Number(route.maxKm) : config.shipping.maxKm } }];
  });
}

/** The route that serves `point`: the closest starting point among those whose coverage reaches it. The server picks the same way. */
export function routeFor(point, config) {
  const reaching = routesOf(config)
    .map((route) => ({ route, dist: haversineKm(route.hub, point) }))
    .filter((x) => x.dist <= x.route.hub.maxKm)
    .sort((a, b) => a.dist - b.dist);
  return reaching[0]?.route ?? null;
}

/** Fee for `km` from `hub` (tier fee plus the hub's surcharge). `covered: false` when beyond the coverage limit (the route's, if the hub carries one). */
export function feeForKm(km, shipping, hub = null) {
  if (km > (hub?.maxKm ?? shipping.maxKm)) return { covered: false, fee: null };
  const tier = shipping.tiers.find((t) => km <= t.upToKm) ?? shipping.tiers.at(-1);
  return { covered: true, fee: tier.fee + (hub?.surcharge ?? 0) };
}
