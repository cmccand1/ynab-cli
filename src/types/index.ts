export interface Config {
  defaultBudget?: string;
  version: string;
}

export interface YnabError {
  id?: string;
  name: string;
  detail: string;
}

export interface OutputOptions {
  compact?: boolean;
}
