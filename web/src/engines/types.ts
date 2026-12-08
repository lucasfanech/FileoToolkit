export interface OutFile { name: string; blob: Blob }
export type Progress = (ratio: number, label?: string) => void;
export type Opts = Record<string, string | number | boolean>;

/** Erreur montrée à l'utilisateur : code = clé de traduction « errors.<code> ». */
export class ToolError extends Error {
  constructor(public code: string, public params?: Record<string, string | number>) {
    super(code);
  }
}
