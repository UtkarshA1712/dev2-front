export interface Message {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: Date;
  isStreaming?: boolean;
  parts?: any[];
}

export interface ChatSession {
  id: string;
  title: string;
  date: string;
}

export enum ModelType {
  GPT_4O = 'iBeeBot 4o',
  GEMINI_PRO = 'Gemini Pro',
}
