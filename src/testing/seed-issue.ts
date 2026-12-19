// Deliberate, minimal Sonar issue used to demonstrate the burndown crew.
// Loose equality (==) instead of strict (===) is flagged by SonarQube.
export function isSameCount(a: number, b: number): boolean {
  return a == b;
}
