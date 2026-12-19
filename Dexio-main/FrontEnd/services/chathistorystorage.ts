// services/chatHistoryStorage.ts
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface ChatHistoryItem {
  id: string;
  title: string;
  timestamp: string;
  messages: { type: 'user' | 'bot'; text: string }[];
}

const CHAT_HISTORY_KEY = '@ChatHistory';

export const chatHistoryStorage = {
  // Save a new chat to history
  async saveChat(chat: ChatHistoryItem): Promise<void> {
    try {
      const existingChats = await chatHistoryStorage.getChats();
      const updatedChats = [...existingChats, chat];
      await AsyncStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(updatedChats));
    } catch (error) {
      console.error('Error saving chat:', error);
      throw new Error('Failed to save chat history');
    }
  },

  // Retrieve all chats from storage
  async getChats(): Promise<ChatHistoryItem[]> {
    try {
      const chatsJson = await AsyncStorage.getItem(CHAT_HISTORY_KEY);
      return chatsJson ? JSON.parse(chatsJson) : [];
    } catch (error) {
      console.error('Error retrieving chats:', error);
      return [];
    }
  },

  // Delete a specific chat by ID
  async deleteChat(chatId: string): Promise<void> {
    try {
      const existingChats = await chatHistoryStorage.getChats();
      const updatedChats = existingChats.filter((chat) => chat.id !== chatId);
      await AsyncStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(updatedChats));
    } catch (error) {
      console.error('Error deleting chat:', error);
      throw new Error('Failed to delete chat');
    }
  },

  // Clear all chat history
  async clearChats(): Promise<void> {
    try {
      await AsyncStorage.removeItem(CHAT_HISTORY_KEY);
    } catch (error) {
      console.error('Error clearing chat history:', error);
      throw new Error('Failed to clear chat history');
    }
  },
};
