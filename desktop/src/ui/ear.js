/**
 * Decides from the loudness of each tenth of a second whether someone spoke,
 * and when they have finished. The twin of Ear in the Android app.
 */
export class Ear {
  constructor() { this.room = 0.0045; this.all = 0; this.loud = 0; this.quiet = 0; }
  /** Whisper makes up sentences when given silence, so silence is never sent. */
  get spoken() { return this.loud >= 3; }
  // Older people pause for longer in the middle of a sentence.
  get finished() { return this.all >= 450 || (this.spoken ? this.quiet >= 18 : this.all >= 80); }
  hear(level) {
    this.all++;
    if (level > Math.max(this.room * 3, 0.0076)) { this.loud++; this.quiet = 0; } else this.quiet++;
    this.room = level < this.room ? Math.max(level, 0.0006) : this.room + (level - this.room) * 0.01;
  }
}
