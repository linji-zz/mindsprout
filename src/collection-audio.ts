import { rarityOrder, type Rarity, type ThemeId } from '../shared/achievements';

// Original, softly voiced musical phrases. No network request or audio download is needed.
const themeNotes: Record<ThemeId, number> = {
  forest: 0, space: 7, ocean: 2, starlight: 9, candy: 4, coral: 5, snow: 12, clockwork: -5,
};

export class CollectionAudio {
  private context?: AudioContext;
  private voices = new Set<OscillatorNode>();

  /** Must be called directly from a user gesture, before waiting for the draw request. */
  async unlock(): Promise<boolean> {
    try {
      this.context ??= new AudioContext();
      await this.context.resume();
      return this.context.state === 'running';
    } catch { return false; }
  }

  private note(semitone: number, delay: number, duration: number, volume = .045, bell = false) {
    const context = this.context;
    if (!context || context.state !== 'running') return;
    const oscillator = context.createOscillator(), gain = context.createGain();
    const start = context.currentTime + delay;
    oscillator.type = bell ? 'sine' : 'triangle';
    oscillator.frequency.value = 261.6256 * 2 ** (semitone / 12);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + .025);
    gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
    oscillator.connect(gain); gain.connect(context.destination);
    this.voices.add(oscillator);
    oscillator.onended = () => { this.voices.delete(oscillator); oscillator.disconnect(); gain.disconnect(); };
    oscillator.start(start); oscillator.stop(start + duration + .03);
  }

  opening(theme?: ThemeId) {
    this.stop();
    const root = theme ? themeNotes[theme] : 0;
    [0, 7, 12, 16, 19, 24].forEach((note, index) => this.note(root + note, index * .16, .55, .027, theme !== 'clockwork'));
    [0, 7, 16].forEach(note => this.note(root + note - 12, 0, 1.1, .012));
  }

  reveal(rarity: Rarity, theme?: ThemeId, speed = 1) {
    this.stop();
    const rank = rarityOrder.indexOf(rarity), root = theme ? themeNotes[theme] : 0;
    const melody = [[12, 19], [12, 16, 19], [7, 12, 16, 19], [0, 7, 12, 16, 19, 24]][rank];
    melody.forEach((note, index) => this.note(root + note, index * .09 / speed, .65 / speed, .035, true));
    if (rank > 1) [0, 4, 7].forEach(note => this.note(root + note, .12 / speed, .9 / speed, .018));
  }

  completion(theme?: ThemeId) {
    this.stop();
    const root = theme ? themeNotes[theme] : 0;
    [12, 16, 19, 24, 19, 28].forEach((note, index) => this.note(root + note, index * .14, .85, .035, true));
    [0, 4, 7, 12].forEach(note => this.note(root + note, .5, 1.2, .015));
  }

  stop() {
    for (const voice of this.voices) {
      try { voice.stop(); } catch { /* An already ended voice is harmless. */ }
      voice.disconnect();
    }
    this.voices.clear();
  }

  dispose() {
    this.stop();
    if (this.context) void this.context.close().catch(() => {});
    this.context = undefined;
  }
}
