/** Invented content only: the owner's game file is private and never belongs in this repository. */
const text = { lore: '', about: '', note: '', plain: 'Plain' };
const r = (id: string, name: string, allocation: Array<[string, number]>, more: object = {}) => ({ ...text, id, name, group: 'Day', status: 'ready', difficulty: 200, importance: 700, period: 1, quota: 1, limit: 1, allocation, attunement: true, completion: 'x', ...more });
const names = ['Crust', 'Crumb', 'Yeast', 'Oven', 'Salt', 'Flour', 'Water', 'Butter', 'Honey'];
export const invented = {
  format: 'everwilt-game', version: 1, revision: 't', source: 't',
  character: { name: 'Tester', className: 'Baker', subclass: 'Apprentice', race: 'Human', patron: 'The Oven' }, levels: { character: 500, aspect: 125 },
  aspects: names.map((name, i) => ({ id: `a${i}`, name, domain: name, epithet: `Something about ${name.toLowerCase()}.`, lore: '', plain: '' })),
  rituals: [
    r('bake', 'Bake', [['a0', 80], ['a8', 20]]),
    r('sweep', 'Sweep <the> floor', [['a3', 100]], { difficulty: 500, period: 7, limit: 2 }),
    r('proof', 'Proof', [['a5', 100]]), r('fold', 'Fold', [['a7', 50], ['a8', 50]]),
    r('plain', 'Plain', [['a1', 100]], { attunement: false }),
    r('steep', 'Steep', [['a6', 100]], { requires: 'cup' }),
    { ...text, id: 'later', name: 'Later', group: 'Day', status: 'open' },
  ],
  items: [{ ...text, id: 'cup', name: 'Cup', category: 'Tools', gold: 100, trial: false, consumable: false }],
  spells: [], achievements: [], docs: [],
};
