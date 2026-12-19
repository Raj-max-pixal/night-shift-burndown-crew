// Deliberate, minimal Sonar issue used to demonstrate the burndown crew.
// The local variable below is never used, which SonarQube flags.
export function sameCount(a: number, b: number): boolean {
  const unusedDifference = a - b;
  return a === b;
}
