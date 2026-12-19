// Deliberate, minimal Sonar issue used to demonstrate the burndown crew.
// Identical expressions on both sides of a binary operator (S1764).
export function isAlwaysEqual(value: number): boolean {
  return value === value;
}
