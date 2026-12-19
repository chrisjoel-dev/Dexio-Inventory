import { FontAwesome } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { Alert, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { BookmarkService } from '../services/bookmarkservice';
import { DownloadService } from '../services/downloadservice';

// ---- Funciones auxiliares ----
const extractContentTitle = (content: string): string => {
  const lines = content.split('\n').filter(line => line.trim());
  if (!lines.length) return 'Contenido';
  const first = lines[0].trim();
  return first.length > 50 ? `${first.slice(0, 47)}...` : first;
};

const getContentPreview = (content: string): string => {
  const lines = content.split('\n').filter(line => line.trim());
  if (lines.length <= 1) return 'Ver contenido completo';
  return lines[1].length > 100 ? `${lines[1].slice(0, 97)}...` : lines[1];
};

// ---- Componente principal ----
export default function RecipeCard({
  content,
  type,
  onShowContent,
}: {
  content: string;
  type: 'chat' | 'recipe' | 'diet';
  onShowContent: (content: string) => void;
}) {
  const safeContent: string =
    typeof content === 'string' ? content : JSON.stringify(content);

  const [isBookmarked, setIsBookmarked] = useState(false);
  const [isLoadingBookmark, setIsLoadingBookmark] = useState(false);

  // 🔹 Si es mensaje normal -> bubble
  if (type === 'chat') {
    return (
      <View style={[styles.messageBubble, styles.botBubble]}>
        <Text style={styles.messageText}>{safeContent}</Text>
      </View>
    );
  }

  const title = extractContentTitle(safeContent);
  const preview = getContentPreview(safeContent);

  useEffect(() => {
    const checkBookmark = async () => {
      const saved = await BookmarkService.isRecipeSaved(title);
      setIsBookmarked(saved);
    };
    checkBookmark();
  }, [title]);

  const handleBookmark = async () => {
    if (isLoadingBookmark) return;
    setIsLoadingBookmark(true);
    try {
      if (isBookmarked) {
        const saved = await BookmarkService.getRecipeByTitle(title);
        if (saved) {
          const res = await BookmarkService.deleteRecipe(saved.id);
          if (res.success) {
            setIsBookmarked(false);
            Alert.alert('Success', 'Recipe removed from your recipe book');
          }
        }
      } else {
        const res = await BookmarkService.saveRecipe(title, safeContent);
        if (res.success) {
          setIsBookmarked(true);
          Alert.alert('Success', 'Recipe saved to your recipe book');
        }
      }
    } finally {
      setIsLoadingBookmark(false);
    }
  };

  const handleDownload = async () => {
    if (Platform.OS === 'web') {
      try {
        const blob = new Blob([safeContent], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `recipe-${Date.now()}.txt`;
        a.click();
        URL.revokeObjectURL(url);
        Alert.alert('Success', 'Download started in your browser');
      } catch (error: any) {
        Alert.alert('Error', error?.message || 'No se pudo descargar');
      }
    } else {
      const res = await DownloadService.downloadContent(safeContent);
      if (!res.success) {
        Alert.alert('Error', res.error || 'No se pudo descargar');
      }
    }
  };

  return (
    <Pressable style={styles.card} onPress={() => onShowContent(safeContent)}>
      <Image
        source={require('../assets/images/icon.png')}
        style={styles.cardImage}
        resizeMode="contain"
      />
      <View style={styles.textContainer}>
        <Text style={styles.title}>{title || 'Recipe'}</Text>
        <Text style={styles.description}>{preview || 'Descripción'}</Text>
        <Text style={styles.details}>
          {type === 'recipe' ? 'Ver Receta Completa' : 'Ver Dieta Completa'}
        </Text>
      </View>

      {/* Botones en fila abajo a la derecha */}
      <View style={styles.actions}>
        <Pressable onPress={handleDownload} style={styles.iconBtn}>
          <FontAwesome name="download" size={20} color="#fff" />
        </Pressable>
        <Pressable
          onPress={handleBookmark}
          style={styles.iconBtn}
          disabled={isLoadingBookmark}
        >
          <FontAwesome
            name={isBookmarked ? 'bookmark' : 'bookmark-o'}
            size={20}
            color="#dd9a0bff"
          />
        </Pressable>
      </View>
    </Pressable>
  );
}

// ---- Estilos ----
const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    backgroundColor: '#858585ff',
    borderRadius: 16,
    padding: 12,
    marginVertical: 8,
    marginHorizontal: 10,
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  cardImage: {
    width: 60,
    height: 60,
    marginRight: 12,
  },
  textContainer: {
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 2,
  },
  description: {
    color: '#fff',
    fontSize: 14,
    marginBottom: 6,
  },
  details: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  actions: {
    flexDirection: 'row',
    alignSelf: 'flex-end',
    marginTop: 10,
  },
  iconBtn: {
    padding: 8,
    marginLeft: 8,
  },
  messageBubble: {
    backgroundColor: '#e6e6e6',
    padding: 10,
    borderRadius: 10,
    maxWidth: '80%',
    alignSelf: 'flex-start',
  },
  messageText: {
    fontSize: 16,
    color: '#333',
  },
  botBubble: {
    backgroundColor: '#e6e6e6',
  },
});

