import { expect, test } from 'vitest'
import type { Species, Trail } from '../src/model'
import { pinCritters } from '../tools/pin-critters'

const species = (name: string, group: string) => ({ name, group, scientific: '' }) as Species
const taxa = {
  bear: species('American Black Bear', 'Mammals'),
  deer: species('Mule Deer', 'Mammals'),
  oak: species('Coast Live Oak', 'Plants'),
}
const trail = (id: string, rows: string[], few = false) =>
  ({ id, rows: rows.map((species_id) => ({ species_id, few }) as Trail['rows'][number]) })

test('map pins vary the animals reported on each trail and keep some paw prints', () => {
  expect(pinCritters([
    trail('a', ['deer', 'bear']), trail('b', ['deer', 'bear']), trail('third', ['bear']), trail('d', ['bear']),
  ], taxa)).toEqual({ a: 'bear', b: 'deer', d: 'bear' })
})

test('a trail with no regularly reported pin animal keeps the paw print', () => {
  expect(pinCritters([trail('plants', ['oak']), trail('rare', ['bear'], true)], taxa)).toEqual({})
})
