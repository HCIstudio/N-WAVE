/**
 * A result file's name as shown: a Display Output's files are called
 * "<workflow>_<its long id>_01_<node>…", of which only the end tells them apart.
 */
export const resultName = (path: string): string =>
  path.replace(/[^/]*_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}_(?=\d{2}_[^/]*$)/, "");
