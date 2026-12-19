// types/index.ts

export interface Message {
  text: string;
  sender: 'user' | 'bot';
  timestamp: string;
}

export interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ApiResponse {
  success: boolean;
  response?: string;
  error?: string;
  details?: string;
  timestamp?: string;
}

export interface ChatRequest {
  message: string;
  conversationHistory: ConversationMessage[];
}

export interface HealthCheckResponse {
  status: string;
  timestamp: string;
}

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