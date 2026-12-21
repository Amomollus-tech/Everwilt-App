/**
 * What Blighted Seed started in this app session. The native player outlives the library
 * screen, so this lives at module level; G22 #8: it is cleared whenever playback is stopped
 * from outside the screen (leaving the app, restore), so it never describes a dead queue.
 */
export const seedSession: { playingId: string | null; queue: string[] | null; playlistId: string | null } = {
  playingId: null, queue: null, playlistId: null,
};

export function clearSeedSession(): void {
  seedSession.playingId = null;
  seedSession.queue = null;
  seedSession.playlistId = null;
}
