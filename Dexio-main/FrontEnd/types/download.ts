export interface DownloadResult {
  success: boolean;
  fileName?: string;
  error?: string;
}

export interface FileInfo {
  name: string;
  uri: string;
  size?: number;
  createdAt?: Date;
}

export enum ContentType {
  RECIPE = 'recipe',
  DIET_PLAN = 'diet_plan',
  GENERAL = 'general'
}

export interface DownloadOptions {
  customFileName?: string;
  includeHeader?: boolean;
  customHeader?: string;
  shareImmediately?: boolean;
}