/** Ignore background-tab pauses; require sustained slow frames before degrading motion. */
export class MapFrameBudget {
  private samples: number[] = [];
  sample(milliseconds: number): boolean {
    if (milliseconds <= 0 || milliseconds > 500) { this.samples = []; return false; }
    this.samples.push(milliseconds);
    if (this.samples.length > 30) this.samples.shift();
    return this.samples.length >= 20 &&
      this.samples.reduce((sum, value) => sum + value, 0) / this.samples.length > 34;
  }
}
