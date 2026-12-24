import { expect, test } from 'vitest'
import { parseRoute, routePath, type Route } from '../src/app-helpers'

const routes: [Route, string][] = [
  [{ page: 'home' }, '/'],
  [{ page: 'browse' }, '/trails'],
  [{ page: 'life' }, '/life'],
  [{ page: 'hikes' }, '/hikes'],
  [{ page: 'about' }, '/about'],
  [{ page: 'privacy' }, '/privacy'],
  [{ page: 'trail', trail: 'osm-w-235394508' }, '/trail/osm-w-235394508'],
  [{ page: 'species', species: '41663' }, '/species/41663'],
  [{ page: 'species', trail: 'osm-r-1', species: '41663', nearby: false }, '/trail/osm-r-1/species/41663'],
  [{ page: 'species', trail: 'osm-r-1', species: '41663', nearby: true }, '/trail/osm-r-1/nearby/41663'],
  [{ page: 'area', area: [-122.5, 37.7, -122.4, 37.8] }, '/trails/area/-122.5000,37.7000,-122.4000,37.8000'],
]

test('every screen has a path that reads back to the same screen', () => {
  for (const [route, path] of routes) {
    expect(routePath(route)).toBe(path)
    expect(parseRoute(path)).toEqual(route)
  }
})

test('ids with reserved characters survive the round trip', () => {
  const route: Route = { page: 'trail', trail: 'local/a b#c' }
  expect(parseRoute(routePath(route))).toEqual(route)
})

test('paths the app does not show are rejected', () => {
  for (const path of ['/nope', '/trail', '/trail/a/b', '/trail/a/birds/1', '/species', '/life/extra', '/%E0%A4%A',
    '/trails/area', '/trails/area/1,2,3', '/trails/area/3,2,1,0', '/trails/area/a,b,c,d'])
    expect(parseRoute(path)).toBeUndefined()
  expect(parseRoute('/trail/a/')).toEqual({ page: 'trail', trail: 'a' })
})
