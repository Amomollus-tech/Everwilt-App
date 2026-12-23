import React, { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { amount, levelOf, pays, percent, rewardFor, unlocked, type GameEvent } from '../game/engine';
import { PackError, type GamePack, type Ritual } from '../game/pack';
import { pickPackFile } from '../game/pickPack';
import { addEvent, GameRefused, loadGame, removeGame, savePack, startOver, undoLast, type Game } from '../game/store';
import { getDatabase } from '../storage';
import { colors, font, minTouch, radius, space } from '../theme';
import { Action, Card, ChoiceChip, SectionHeading, styles as ui } from '../ui/components';

const PAGES = [['today', 'Today'], ['character', 'Character'], ['shop', 'Shop'], ['lore', 'Lore'], ['log', 'Log'], ['game', 'Game']] as const;
type Page = (typeof PAGES)[number][0];

/** A bar with its numbers in words for screen readers; the numbers are always written beside it too. */
function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const f = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={s.bar}><View style={[s.fill, { width: `${f * 100}%` }]} /></View>;
}

/** A tappable row that opens to show more. */
function Fold({ title, side, children, muted, inner }: { title: string; side?: string; children: ReactNode; muted?: boolean; inner?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={inner ? undefined : s.row}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={side ? `${title}, ${side}` : title} onPress={() => setOpen(o => !o)} style={s.foldHead}>
        <Text style={[inner ? ui.muted : ui.text, s.grow, muted && s.faint]}>{`${open ? '▾' : '▸'} ${title}`}</Text>
        {side ? <Text style={ui.muted}>{side}</Text> : null}
      </Pressable>
      {open ? <View style={s.foldBody}>{children}</View> : null}
    </View>
  );
}
const Body = ({ children }: { children: string }) => (children ? <Text style={s.body}>{children}</Text> : null);
const Lore = ({ children }: { children: string }) => (children ? <Text style={s.lore}>{children}</Text> : null);

const every = (r: Ritual) => {
  const q = r.quota === 1 ? 'Once' : `${r.quota} times`;
  return r.period === 1 ? `${q} a day` : r.period === 7 ? `${q} a week` : `${q} every ${r.period} days`;
};

/** The Everwilt practice game: runs the owner's private game file. Plain for now; the Dashboard art goes on top later. */
export function EverwiltGame() {
  const [game, setGame] = useState<Game | null>(null);
  const [ready, setReady] = useState(false);
  /** A file is stored but can't be opened. */
  const [broken, setBroken] = useState(false);
  const [page, setPage] = useState<Page>('today');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState('');
  const inFlight = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const reload = useCallback(async () => { const g = await loadGame(await getDatabase()); if (alive.current) setGame(g); }, []);
  useEffect(() => {
    void (async () => {
      try { await reload(); } catch (e) { if (alive.current) { setBroken(true); setProblem(e instanceof PackError ? e.message : 'The game could not be opened.'); } }
      if (alive.current) setReady(true);
    })();
  }, [reload]);

  /** One action at a time, so a double tap can't do something twice. */
  const run = (fn: () => Promise<string | void>) => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setProblem(''); setNote(''); setLast('');
    void (async () => {
      try { const m = await fn(); if (alive.current && m) setNote(m); }
      catch (e) { if (alive.current) setProblem(e instanceof GameRefused || e instanceof PackError ? e.message : `That did not work (${e instanceof Error ? e.message.slice(0, 140) : 'unknown reason'}).`); }
      finally { inFlight.current = false; if (alive.current) setBusy(false); }
    })();
  };
  const act = (event: GameEvent, say?: (before: Game, after: Game) => string) => run(async () => {
    const before = game!;
    const after = await addEvent(await getDatabase(), event, new Date().toISOString());
    if (alive.current) { setGame(after); if (event.kind === 'perform') setLast(event.ritual); }
    return say?.(before, after);
  });
  const load = () => run(async () => {
    const json = await pickPackFile();
    if (json === null) return;
    const pack = await savePack(await getDatabase(), json, new Date().toISOString());
    await reload();
    return `Loaded: ${pack.rituals.length} rituals, ${pack.items.length} items and ${pack.docs.length} lore entries.`;
  });

  const messages = (
    <>
      {note ? <Text accessibilityLiveRegion="polite" style={ui.text}>{note}</Text> : null}
      {problem ? <Text accessibilityRole="alert" style={ui.text}>{problem}</Text> : null}
    </>
  );
  if (!ready) return null;
  if (!game) return (
    <Card ornate>
      <SectionHeading>Everwilt</SectionHeading>
      <Text style={ui.muted}>Load your private Everwilt game file to bring in your character, rituals, shop and lore. It stays encrypted on this phone.</Text>
      {messages}
      <Action label="Load game file" disabled={busy} onPress={load} />
      {broken ? <Action label="Remove the loaded file" disabled={busy} onPress={() => run(async () => { await removeGame(await getDatabase()); await reload(); setBroken(false); return 'Removed.'; })} /> : null}
    </Card>
  );

  const { pack, state } = game;
  const lv = levelOf(state.xp, pack.levels.character);
  const c = pack.character;

  const done = (r: Ritual) => act({ kind: 'perform', ritual: r.id }, (b, a) => {
    const x = a.state.xp - b.state.xp, g = a.state.gold - b.state.gold, m = a.state.mana - b.state.mana;
    if (!x && !g && !m) return `${r.name}: recorded, no more rewards ${b.state.paused ? 'today' : 'this period'}.`;
    const up = levelOf(a.state.xp, pack.levels.character).level > levelOf(b.state.xp, pack.levels.character).level ? ` You reached level ${levelOf(a.state.xp, pack.levels.character).level}.` : '';
    const asp = pack.aspects.filter(z => levelOf(a.state.aspectXp[z.id]!, pack.levels.aspect).level > levelOf(b.state.aspectXp[z.id]!, pack.levels.aspect).level).map(z => ` ${z.name} grew to level ${levelOf(a.state.aspectXp[z.id]!, pack.levels.aspect).level}.`).join('');
    return `${r.name}: +${amount(x)} XP, +${amount(g)} Gold, +${amount(m)} Mana.${up}${asp}`;
  });

  return (
    <>
      <Card ornate>
        <Text accessibilityRole="header" style={s.name}>{c.name}</Text>
        <Text style={ui.text}>{`Level ${lv.level} ${c.className} · ${c.subclass}`}</Text>
        <Bar value={lv.into} max={lv.need} label={`${amount(lv.into)} of ${amount(lv.need)} XP to level ${lv.level + 1}`} />
        <Text style={ui.muted}>{`${amount(lv.into)} / ${amount(lv.need)} XP`}</Text>
        <View style={s.stats}>
          {([['Gold', state.gold], ['Mana', state.mana]] as const).map(([n, v]) => <View key={n} accessible accessibilityLabel={`${amount(v)} ${n}`} style={s.stat}><Text style={ui.value}>{amount(v)}</Text><Text style={ui.muted}>{n}</Text></View>)}
          <View accessible accessibilityLabel={`Day ${state.day}${state.paused ? ', set aside' : state.rest ? ', resting' : ''}`} style={s.stat}><Text style={ui.value}>{String(state.day)}</Text><Text style={ui.muted}>{state.paused ? 'Day · set aside' : state.rest ? 'Day · resting' : 'Day'}</Text></View>
        </View>
        <Text style={ui.muted}>Practice game. Nothing here is your real campaign.</Text>
      </Card>
      <View style={ui.actions}>{PAGES.map(([id, label]) => <ChoiceChip key={id} label={label} a11yLabel={`${label} page`} selected={page === id} onPress={() => { setPage(id); setNote(''); setLast(''); setProblem(''); }} />)}</View>
      {(note && !last) || problem ? <Card>{messages}</Card> : null}
      {page === 'today' ? <Today game={game} busy={busy} done={done} said={last ? { id: last, note } : null} act={act} undo={() => run(async () => { await undoLast(await getDatabase()); await reload(); return 'Took back the last thing.'; })} />
        : page === 'character' ? <Character game={game} />
        : page === 'shop' ? <Shop game={game} busy={busy} act={act} />
        : page === 'lore' ? <LorePage pack={pack} />
        : page === 'log' ? <Log game={game} />
        : <Manage game={game} busy={busy} load={load} act={act} startOver={() => run(async () => { await startOver(await getDatabase()); await reload(); return 'Started over at Day 1.'; })} />}
    </>
  );
}

type Act = (e: GameEvent, say?: (b: Game, a: Game) => string) => void;

function Today({ game, busy, done, said, act, undo }: { game: Game; busy: boolean; done: (r: Ritual) => void; said: { id: string; note: string } | null; act: Act; undo: () => void }) {
  const { pack, state } = game;
  const order = pack.aspects.map(a => a.id);
  const aspect = (id: string) => pack.aspects.find(a => a.id === id)?.name ?? id;
  const playable = pack.rituals.filter(r => r.status !== 'open');
  const row = (r: Ritual) => {
    const st = state.rituals[r.id]!, open = unlocked(r, state), w = rewardFor(r, st, order);
    const paid = !pays(r, state) && open;
    const need = pack.items.find(i => i.id === r.requires)?.name;
    return (
      <View key={r.id} style={s.row}>
        <View style={s.line}>
          <View style={s.grow}>
            <Text style={ui.text}>{r.name}</Text>
            <Text style={ui.muted}>{r.plain}</Text>
            <Text style={ui.muted}>{open ? `${amount(w.xp)} XP · ${amount(w.gold)} Gold · ${amount(w.mana)} Mana` : `Locked. Get ${need} in the Shop.`}</Text>
          </View>
          <Action label={paid ? 'Done ✓' : 'Do it'} a11yLabel={paid ? `${r.name}, done. Record again` : `Do ${r.name}`} disabled={busy || !open} onPress={() => done(r)} />
        </View>
        {said?.id === r.id && said.note ? <Text accessibilityLiveRegion="polite" style={s.said}>{said.note.replace(`${r.name}: `, '')}</Text> : null}
        <Fold inner title="About" side={r.period === 1 ? '' : `Day ${st.dayPos + 1} of ${r.period}`}>
          <Lore>{r.lore}</Lore>
          <Body>{r.about}</Body>
          {r.completion ? <Text style={ui.muted}>{`Counts as done: ${r.completion}`}</Text> : null}
          <Text style={ui.muted}>{`${every(r)}. Aspects: ${w.aspects.map(([id]) => `${aspect(id)} ${r.allocation!.find(x => x[0] === id)![1]}%`).join(', ')}.`}</Text>
          <Text style={ui.muted}>{`Attunement ${percent(st.att).toFixed(0)}%. Times done: ${st.performed}. Periods finished: ${st.finished}.`}</Text>
          {r.note ? <Text style={ui.muted}>{r.note}</Text> : null}
          {(['difficulty', 'importance'] as const).map(k => (
            <View key={k} style={s.line}>
              <Text style={[ui.muted, s.grow]}>{`${k === 'difficulty' ? 'Difficulty' : 'Importance'} ${st[k] / 10}`}</Text>
              {[-50, 50].map(d => <Action key={d} label={d < 0 ? '−5' : '+5'} a11yLabel={`${r.name} ${k} ${d < 0 ? 'down' : 'up'} 5`} disabled={busy || st[k] + d < 0 || st[k] + d > 1000} onPress={() => act({ kind: 'tune', ritual: r.id, difficulty: st.difficulty, importance: st.importance, [k]: st[k] + d })} />)}
            </View>
          ))}
        </Fold>
      </View>
    );
  };
  const later = pack.rituals.filter(r => r.status === 'open');
  return (
    <>
      <Card><SectionHeading>Every day</SectionHeading>{playable.filter(r => r.period === 1).map(row)}</Card>
      <Card><SectionHeading>This week</SectionHeading>{playable.filter(r => r.period !== 1).map(row)}</Card>
      <Card>
        <SectionHeading>End of day</SectionHeading>
        <Text style={ui.muted}>{state.rest ? 'Resting. Nothing is due and nothing is lost. Anything you do still pays.' : 'Closing the day moves on to the next one. Do it as often as you like while practising.'}</Text>
        <View style={ui.actions}>
          <Action label={`Close day ${state.day}`} disabled={busy} onPress={() => act({ kind: 'close' }, (_, a) => `Day ${a.state.day} begins.${a.state.paused ? ' It is set aside: nothing counts today.' : ''}`)} />
          <Action label={state.rest ? 'Stop resting' : 'Rest today'} disabled={busy || state.paused} onPress={() => act({ kind: 'rest', on: !state.rest })} />
          <Action label="Undo last" disabled={busy || game.events.length === 0} onPress={undo} />
        </View>
      </Card>
      {later.length ? <Card><SectionHeading>Not decided yet</SectionHeading>{later.map(r => <Fold key={r.id} title={r.name} side={r.plain === 'Open' ? '' : r.plain} muted><Lore>{r.lore}</Lore><Body>{r.about === 'Unresolved.' ? '' : r.about}</Body><Text style={ui.muted}>{r.note}</Text></Fold>)}</Card> : null}
    </>
  );
}

function Character({ game }: { game: Game }) {
  const { pack, state } = game;
  const c = pack.character;
  return (
    <>
      <Card>
        <SectionHeading>Character</SectionHeading>
        <Text style={s.body}>{`${c.race} ${c.className}, ${c.subclass}\nPatron: ${c.patron}\nTotal XP: ${amount(state.xp)}\nGold earned so far: ${amount(state.goldEarned)}`}</Text>
      </Card>
      <Card>
        <SectionHeading>Aspects</SectionHeading>
        {pack.aspects.map(a => {
          const l = levelOf(state.aspectXp[a.id]!, pack.levels.aspect);
          return (
            <View key={a.id}>
              <Fold title={a.name} side={`Level ${l.level}`}><Lore>{`${a.epithet}\n\n${a.lore}`}</Lore><Text style={ui.text}>{a.domain}</Text><Body>{a.plain}</Body></Fold>
              <Bar value={l.into} max={l.need} label={`${a.name}: ${amount(l.into)} of ${amount(l.need)} XP to level ${l.level + 1}`} />
              <Text style={ui.muted}>{`${amount(l.into)} / ${amount(l.need)} XP`}</Text>
            </View>
          );
        })}
      </Card>
      <Card>
        <SectionHeading>Attunement</SectionHeading>
        {pack.rituals.filter(r => r.attunement).map(r => { const p = percent(state.rituals[r.id]!.att); return <View key={r.id} style={s.att}><View style={s.line}><Text style={[ui.muted, s.grow]}>{r.name}</Text><Text style={ui.muted}>{`${p.toFixed(0)}%`}</Text></View><Bar value={p} max={100} label={`${r.name} attunement ${p.toFixed(0)}%`} /></View>; })}
      </Card>
      <Card><SectionHeading>Spells</SectionHeading><Text style={ui.muted}>Locked. Costs and unlock rules are not decided yet.</Text>{pack.spells.map(x => <Fold key={x.id} title={x.name} muted><Text style={ui.text}>{x.plain}</Text><Body>{x.about}</Body>{x.former ? <Text style={ui.muted}>{`Earlier idea: ${x.former}`}</Text> : null}</Fold>)}</Card>
      <Card><SectionHeading>Achievements</SectionHeading><Text style={ui.muted}>Not switched on yet. This is the written list.</Text>{pack.achievements.map(x => <Fold key={x.id} title={x.name} side={x.status === 'Retired' ? 'Retired' : ''} muted><Lore>{x.lore}</Lore><Body>{x.condition}</Body><Text style={ui.muted}>{x.rewards}</Text></Fold>)}</Card>
    </>
  );
}

function Shop({ game, busy, act }: { game: Game; busy: boolean; act: Act }) {
  const { pack, state } = game;
  const gold = Math.max(0, state.gold);
  const have = pack.items.filter(i => state.owned[i.id]);
  return (
    <>
      <Card>
        <SectionHeading>Inventory</SectionHeading>
        {have.length ? have.map(i => (
          <View key={i.id} style={[s.row, s.line]}>
            <Text style={[ui.text, s.grow]}>{i.consumable ? `${i.name} × ${state.owned[i.id]}` : i.name}</Text>
            {i.effect ? <Action label="Use" a11yLabel={`Use ${i.name}`} disabled={busy || state.pauseNext} onPress={() => act({ kind: 'use', item: i.id }, b => `Day ${b.state.day + 1} is set aside.`)} /> : null}
          </View>
        )) : <Text style={ui.muted}>Nothing yet.</Text>}
      </Card>
      {[...new Set(pack.items.map(i => i.category))].map(cat => (
        <Card key={cat}>
          <SectionHeading>{cat}</SectionHeading>
          {pack.items.filter(i => i.category === cat).map(i => {
            const owned = !i.consumable && !!state.owned[i.id];
            return (
              <Fold key={i.id} title={i.name} side={owned ? 'Owned' : i.gold === null ? 'No price yet' : `${i.gold.toLocaleString('en-US')} Gold`}>
                <Lore>{i.lore}</Lore>
                {i.plain ? <Text style={ui.text}>{i.plain}</Text> : null}
                {i.counterpart ? <Text style={ui.muted}>{`Real thing: ${i.counterpart}`}</Text> : null}
                {i.trial ? <Text style={ui.muted}>This price is only a placeholder in your canon.</Text> : null}
                {owned ? null : (
                  <View style={ui.actions}>
                    {i.gold !== null ? <Action label={i.gold * 100 <= gold ? 'Buy' : `Need ${(i.gold - Math.floor(gold / 100)).toLocaleString('en-US')} more`} a11yLabel={`Buy ${i.name}`} disabled={busy || i.gold * 100 > gold} onPress={() => act({ kind: 'buy', item: i.id }, () => `${i.name} is yours.`)} /> : null}
                    <Action label="I already own it" a11yLabel={`I already own ${i.name}`} disabled={busy} onPress={() => act({ kind: 'own', item: i.id }, () => `${i.name} added.`)} />
                  </View>
                )}
              </Fold>
            );
          })}
        </Card>
      ))}
    </>
  );
}

const SHOWN = 60;
function LorePage({ pack }: { pack: GamePack }) {
  const groups = [...new Set(pack.docs.map(d => d.group))];
  const [group, setGroup] = useState(groups[0] ?? '');
  const [q, setQ] = useState('');
  const k = q.trim().toLowerCase();
  const hits = k ? pack.docs.filter(d => d.title.toLowerCase().includes(k) || d.text.toLowerCase().includes(k)).sort((a, b) => Number(b.title.toLowerCase().includes(k)) - Number(a.title.toLowerCase().includes(k))) : pack.docs.filter(d => d.group === group);
  const [limit, setLimit] = useState(SHOWN);
  useEffect(() => setLimit(SHOWN), [group, k]);
  return (
    <Card>
      <SectionHeading>Lore and rules</SectionHeading>
      <TextInput accessibilityLabel="Search lore" placeholder="Search everything" placeholderTextColor={colors.placeholder} value={q} onChangeText={setQ} autoCorrect={false} maxLength={80} style={s.input} />
      {k ? <Text accessibilityLiveRegion="polite" style={ui.muted}>{hits.length === 1 ? '1 entry' : `${hits.length} entries`}</Text> : <View style={ui.actions}>{groups.map(g => <ChoiceChip key={g} label={g} selected={g === group} onPress={() => setGroup(g)} />)}</View>}
      {hits.slice(0, limit).map(d => <Fold key={d.id} title={d.title} side={k ? d.group : ''}><Body>{d.text}</Body></Fold>)}
      {hits.length > limit ? <Action label={`Show ${Math.min(SHOWN, hits.length - limit)} more`} onPress={() => setLimit(n => n + SHOWN)} /> : null}
    </Card>
  );
}

function Log({ game }: { game: Game }) {
  const { pack, state } = game;
  const name = (id: string) => pack.aspects.find(a => a.id === id)?.name ?? id;
  const signed = (n: number) => `${n < 0 ? '−' : '+'}${amount(Math.abs(n))}`;
  return (
    <Card>
      <SectionHeading>Everything so far</SectionHeading>
      {state.ledger.length ? [...state.ledger].reverse().slice(0, 100).map(l => (
        <View key={l.seq} style={s.row}>
          <Text style={ui.text}>{`Day ${l.day} · ${l.title}`}</Text>
          {l.detail ? <Text style={ui.muted}>{l.detail}</Text> : null}
          {l.xp || l.gold || l.mana ? <Text style={ui.muted}>{[l.xp ? `${signed(l.xp)} XP` : '', l.gold ? `${signed(l.gold)} Gold` : '', l.mana ? `${signed(l.mana)} Mana` : '', ...l.aspects.map(([id, n]) => `${name(id)} ${signed(n)}`)].filter(Boolean).join(' · ')}</Text> : null}
        </View>
      )) : <Text style={ui.muted}>Nothing yet. Do a ritual on the Today page.</Text>}
      {state.ledger.length > 100 ? <Text style={ui.muted}>Showing the latest 100.</Text> : null}
    </Card>
  );
}

function Manage({ game, busy, load, act, startOver: again }: { game: Game; busy: boolean; load: () => void; act: Act; startOver: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <Card>
      <SectionHeading>Practice tools</SectionHeading>
      <Text style={ui.muted}>For trying things out. Ritual numbers can be changed under About on the Today page.</Text>
      <View style={ui.actions}>{[100, 1000].map(n => <Action key={n} label={`+${n.toLocaleString('en-US')} Gold`} a11yLabel={`Add ${n} practice Gold`} disabled={busy} onPress={() => act({ kind: 'grant', gold: n }, () => `Added ${n.toLocaleString('en-US')} Gold.`)} />)}</View>
      {sure ? (
        <>
          <Text style={ui.text}>Start over at Day 1? This clears your practice progress. The game file stays loaded.</Text>
          <View style={ui.actions}><Action label="Yes, start over" disabled={busy} onPress={() => { setSure(false); again(); }} /><Action label="Cancel" onPress={() => setSure(false)} /></View>
        </>
      ) : <Action label="Start over" disabled={busy} onPress={() => setSure(true)} />}
      <SectionHeading>Game file</SectionHeading>
      <Text style={ui.muted}>{`Revision ${game.pack.revision}, from ${game.pack.source}. Loading a newer file keeps your progress.`}</Text>
      <Action label="Load a newer game file" disabled={busy} onPress={load} />
      <Text style={ui.muted}>The practice game is not in backups yet.</Text>
    </Card>
  );
}

const s = StyleSheet.create({
  name: { color: colors.text, ...font.section },
  bar: { height: 12, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.field, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: '#7A1238' },
  stats: { flexDirection: 'row', gap: space.sm },
  stat: { flex: 1 },
  row: { borderTopWidth: 1, borderColor: colors.border, paddingTop: space.xs, gap: space.xxs },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  grow: { flex: 1 },
  foldHead: { minHeight: minTouch, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  foldBody: { gap: space.xs, paddingBottom: space.sm },
  faint: { fontWeight: '400' },
  said: { color: colors.accent, ...font.body, fontWeight: '700' },
  att: { gap: space.xxs },
  body: { color: colors.text, ...font.body },
  lore: { color: colors.muted, ...font.body, fontFamily: 'CrimsonText-Italic', fontSize: 18, lineHeight: 25 },
  input: { minHeight: minTouch, borderWidth: 1, borderColor: colors.borderInteractive, borderRadius: radius.sm, paddingHorizontal: space.sm, color: colors.text, backgroundColor: colors.field, ...font.body },
});
