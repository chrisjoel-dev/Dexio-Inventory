import { FontAwesome } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useEffect, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ChatHistoryItem, chatHistoryStorage } from '../services/chathistorystorage';

interface ExtendedChatHistoryItem extends ChatHistoryItem {
  isFavorite?: boolean;
}

interface ChatHistoryModalProps {
  visible: boolean;
  onClose: () => void;
  onSelectChat?: (chat: ChatHistoryItem) => void;
  onNewChat?: () => void;
}

class FavoritesManager {
  private static FAVORITES_KEY = 'chat_favorites';

  static async getFavorites(): Promise<string[]> {
    try {
      const favorites = await AsyncStorage.getItem(this.FAVORITES_KEY);
      return favorites ? JSON.parse(favorites) : [];
    } catch (error) {
      console.error('Error loading favorites:', error);
      return [];
    }
  }

  static async addFavorite(chatId: string): Promise<void> {
    try {
      const favorites = await this.getFavorites();
      if (!favorites.includes(chatId)) {
        favorites.push(chatId);
        await AsyncStorage.setItem(this.FAVORITES_KEY, JSON.stringify(favorites));
      }
    } catch (error) {
      console.error('Error adding favorite:', error);
    }
  }

  static async removeFavorite(chatId: string): Promise<void> {
    try {
      const favorites = await this.getFavorites();
      const updatedFavorites = favorites.filter(id => id !== chatId);
      await AsyncStorage.setItem(this.FAVORITES_KEY, JSON.stringify(updatedFavorites));
    } catch (error) {
      console.error('Error removing favorite:', error);
    }
  }

  static async toggleFavorite(chatId: string): Promise<boolean> {
    try {
      const favorites = await this.getFavorites();
      const isFavorite = favorites.includes(chatId);

      if (isFavorite) {
        await this.removeFavorite(chatId);
        return false;
      } else {
        await this.addFavorite(chatId);
        return true;
      }
    } catch (error) {
      console.error('Error toggling favorite:', error);
      return false;
    }
  }
}

function ChatHistoryModal({ visible, onClose, onSelectChat, onNewChat }: ChatHistoryModalProps) {
  const [chatHistory, setChatHistory] = useState<ExtendedChatHistoryItem[]>([]);
  const [showOnlyFavorites, setShowOnlyFavorites] = useState(false);

  useEffect(() => {
    if (visible) {
      const loadChats = async () => {
        try {
          const chats = await chatHistoryStorage.getChats();
          const favorites = await FavoritesManager.getFavorites();

          // Quitar duplicados por ID
          const uniqueChats = Array.from(
            new Map(chats.map(chat => [chat.id, chat])).values()
          );

          // Extiende con favoritos
          const extendedChats: ExtendedChatHistoryItem[] = uniqueChats.map(chat => ({
            ...chat,
            isFavorite: favorites.includes(chat.id)
          }));

          // ✅ Siempre actualiza el estado (sin comparación de prevIds)
          setChatHistory(extendedChats);
        } catch (error) {
          console.error('Error loading chats:', error);
        }
      };
      loadChats();
    }
  }, [visible]);

  const handleDeleteChat = async (chatId: string) => {
    const confirmDelete = () => {
      if (Platform.OS === 'web') {
        return window.confirm('¿Estás seguro de que quieres eliminar este chat?');
      } else {
        return new Promise<boolean>((resolve) => {
          require('react-native').Alert.alert(
            'Eliminar Chat',
            '¿Estás seguro de que quieres eliminar este chat?',
            [
              { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Eliminar', style: 'destructive', onPress: () => resolve(true) },
            ]
          );
        });
      }
    };

    const confirmed = await (async () => {
      const result = confirmDelete();
      if (result instanceof Promise) {
        return await result;
      }
      return result;
    })();

    if (confirmed) {
      try {
        await chatHistoryStorage.deleteChat(chatId);
        await FavoritesManager.removeFavorite(chatId);
        setChatHistory((prev) => prev.filter((chat) => chat.id !== chatId));
      } catch (error) {
        console.error('Error deleting chat:', error);
      }
    }
  };

  const handleToggleFavorite = async (chatId: string) => {
    try {
      const newFavoriteStatus = await FavoritesManager.toggleFavorite(chatId);
      setChatHistory((prev) =>
        prev.map((chat) =>
          chat.id === chatId ? { ...chat, isFavorite: newFavoriteStatus } : chat
        )
      );
    } catch (error) {
      console.error('Error toggling favorite:', error);
    }
  };

  const handleSelectChat = (chat: ExtendedChatHistoryItem) => {
    if (onSelectChat) {
      const { isFavorite, ...originalChat } = chat;
      onSelectChat(originalChat);
    }
    onClose();
  };

  const handleNewChat = () => {
    if (onNewChat) onNewChat();
    onClose();
  };

  const toggleFavoritesFilter = () => {
    setShowOnlyFavorites(!showOnlyFavorites);
  };

  const filteredChats = showOnlyFavorites
    ? chatHistory.filter((chat) => chat.isFavorite)
    : chatHistory;

  const favoritesCount = chatHistory.filter((chat) => chat.isFavorite).length;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.modalContainer}>
          <View style={styles.header}>
            <Text style={styles.headerTitle}>Chat History</Text>
            <View style={styles.headerButtons}>
              <Pressable
                style={[styles.filterButton, showOnlyFavorites && styles.filterButtonActive]}
                onPress={toggleFavoritesFilter}
              >
                <FontAwesome
                  name={showOnlyFavorites ? 'star' : 'star-o'}
                  size={16}
                  color={showOnlyFavorites ? '#ffd700' : '#666'}
                />
                {favoritesCount > 0 && (
                  <Text
                    style={[
                      styles.favoriteCount,
                      showOnlyFavorites && styles.favoriteCountActive,
                    ]}
                  >
                    {favoritesCount}
                  </Text>
                )}
              </Pressable>
              <Pressable style={styles.newChatButton} onPress={handleNewChat}>
                <FontAwesome name="pencil-square-o" size={20} color="#666" />
              </Pressable>
              <Pressable style={styles.closeButton} onPress={onClose}>
                <FontAwesome name="times" size={20} color="#666" />
              </Pressable>
            </View>
          </View>

          <ScrollView style={styles.chatList} showsVerticalScrollIndicator={false}>
            {filteredChats.map((chat) => (
              <View key={chat.id} style={styles.chatItem}>
                <Pressable style={styles.chatContent} onPress={() => handleSelectChat(chat)}>
                  <Pressable
                    style={styles.chatIcon}
                    onPress={() => handleToggleFavorite(chat.id)}
                  >
                    <FontAwesome
                      name={chat.isFavorite ? 'star' : 'star-o'}
                      size={16}
                      color={chat.isFavorite ? '#ffd700' : '#666'}
                    />
                  </Pressable>
                  <View style={styles.chatInfo}>
                    <Text style={styles.chatTitle} numberOfLines={1}>
                      {chat.title}
                    </Text>
                    <Text style={styles.chatTimestamp}>{chat.timestamp}</Text>
                  </View>
                </Pressable>

                <Pressable
                  style={styles.deleteButton}
                  onPress={() => handleDeleteChat(chat.id)}
                >
                  <Text style={styles.deleteText}>delete</Text>
                </Pressable>
              </View>
            ))}

            {filteredChats.length === 0 && (
              <View style={styles.emptyState}>
                <Text style={styles.emptyText}>
                  {showOnlyFavorites
                    ? 'No hay chats marcados como favoritos'
                    : 'No hay historial de chats'}
                </Text>
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-start',
    alignItems: 'flex-start',
  },
  modalContainer: {
    backgroundColor: 'white',
    width: Platform.OS === 'web' ? '50%' : '75%',
    height: '100%',
    borderTopRightRadius: 20,
    borderBottomRightRadius: 20,
    paddingTop: 50,
    shadowColor: '#000',
    shadowOffset: { width: 2, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
    elevation: 5,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  headerButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#333',
  },
  filterButton: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 5,
    paddingHorizontal: 8,
    borderRadius: 15,
    backgroundColor: '#f5f5f5',
    gap: 4,
  },
  filterButtonActive: { backgroundColor: '#fff3cd' },
  favoriteCount: {
    fontSize: 11,
    fontWeight: '600',
    color: '#666',
    minWidth: 16,
    textAlign: 'center',
  },
  favoriteCountActive: { color: '#b8860b' },
  newChatButton: { padding: 5 },
  closeButton: { padding: 5 },
  chatList: { flex: 1, paddingHorizontal: 20, paddingTop: 10 },
  chatItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  chatContent: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  chatIcon: { marginRight: 12, padding: 2 },
  chatInfo: { flex: 1 },
  chatTitle: { fontSize: 14, color: '#333', marginBottom: 2 },
  chatTimestamp: { fontSize: 12, color: '#999' },
  deleteButton: { paddingHorizontal: 8, paddingVertical: 4 },
  deleteText: { fontSize: 12, color: '#ff6b6b', fontWeight: '500' },
  emptyState: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 50 },
  emptyText: { fontSize: 16, color: '#999', textAlign: 'center' },
});

export default ChatHistoryModal;
