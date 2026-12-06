/** CLI options parsed for `lined migrate`. */
export interface MigrationOptions {
  interactive: boolean;
  agent?: string | Array<string> | false;
  editor?: string | false;
  hooks?: boolean;
  full?: boolean;
}
