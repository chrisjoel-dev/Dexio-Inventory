import { BookmarkService, SavedRecipe } from '@/services/bookmarkservice';
import { FontAwesome } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';


interface RecipeBookModalProps {
  visible: boolean;
  onClose: () => void;
  onSelectRecipe?: (recipe: SavedRecipe) => void;
}


export default function RecipeBookModal({ visible, onClose, onSelectRecipe }: RecipeBookModalProps) {
  const [savedRecipes, setSavedRecipes] = useState<SavedRecipe[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameTarget, setRenameTarget] = useState<SavedRecipe | null>(null);
  const [renameTitle, setRenameTitle] = useState('');

  useEffect(() => {
    if (visible) {
      loadSavedRecipes();
    }
  }, [visible]);

  const loadSavedRecipes = async () => {
    try {
      setIsLoading(true);
      const recipes = await BookmarkService.getSavedRecipes();
      setSavedRecipes(recipes);
    } catch (error) {
      console.error('Error loading saved recipes:', error);
      Alert.alert('Error', 'Could not load saved recipes');
    } finally {
      setIsLoading(false);
    }
  };

  const deleteRecipe = async (recipeId: string) => {
    Alert.alert(
      'Confirm deletion',
      'Are you sure you want to delete this recipe?',
      [
        {
          text: 'cancel',
          style: 'cancel',
        },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await BookmarkService.deleteRecipe(recipeId);
              if (res.success) {
                await loadSavedRecipes();
              } else {
                Alert.alert('Error', res.error || 'Could not delete recipe');
              }
            } catch (error) {
              console.error('Error deleting recipe:', error);
              Alert.alert('Error', 'Could not delete recipe');
            }
          },
        },
      ]
    );
  };

  const handleRecipePress = (recipe: SavedRecipe) => {
    if (onSelectRecipe) {
      onSelectRecipe(recipe);
    }
    onClose();
  };

  const renderRecipeItem = (recipe: SavedRecipe) => (
    <TouchableOpacity
      key={recipe.id}
      style={styles.recipeItem}
      onPress={() => handleRecipePress(recipe)}
    >
      <View style={styles.recipeHeader}>
        <FontAwesome name="cutlery" size={16} color="#666" />
        <Text style={styles.recipeTitle} numberOfLines={1}>
          {recipe.title}
        </Text>
        <Pressable
          style={styles.actionIcon}
          onPress={() => {
            setRenameTarget(recipe);
            setRenameTitle(recipe.title);
            setIsRenaming(true);
          }}
        >
          <FontAwesome name="pencil" size={14} color="#2e7d32" />
        </Pressable>
        <Pressable
          style={styles.deleteButton}
          onPress={() => deleteRecipe(recipe.id)}
        >
          <FontAwesome name="trash" size={14} color="#ff4444" />
        </Pressable>
      </View>
      <Text style={styles.recipeDate}>
        Guardada: {new Date(recipe.savedAt).toLocaleDateString()}
      </Text>
      <Text style={styles.recipePreview} numberOfLines={2}>
        {recipe.content.replace(/[#*\-]/g, '').substring(0, 100)}...
      </Text>
    </TouchableOpacity>
  );

  return (
    <>
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
    >
      <View style={styles.container}>
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <FontAwesome name="book" size={24} color="#333" />
            <Text style={styles.title}>Recipe Book</Text>
          </View>
          <Pressable style={styles.closeButton} onPress={onClose}>
            <FontAwesome name="times" size={24} color="#666" />
          </Pressable>
        </View>

        {savedRecipes.length > 0 && (
          <View style={styles.actionButtons}>
            <Text style={styles.recipeCount}>
              {savedRecipes.length} recipe{savedRecipes.length !== 1 ? 's' : ''} saved
            </Text>
          </View>
        )}

        <ScrollView style={styles.content}>
          {isLoading ? (
            <View style={styles.centerMessage}>
              <Text style={styles.loadingText}>Loading recipes...</Text>
            </View>
          ) : savedRecipes.length === 0 ? (
            <View style={styles.centerMessage}>
              <FontAwesome name="book" size={48} color="#ccc" />
              <Text style={styles.emptyTitle}>Your recipe book is empty</Text>
              <Text style={styles.emptySubtitle}>
                The recipes you save will appear here
              </Text>
            </View>
          ) : (
            <View style={styles.recipesList}>
              {savedRecipes.map(renderRecipeItem)}
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>

    {/* Rename modal */}
    <Modal
      visible={isRenaming}
      animationType="fade"
      transparent
      onRequestClose={() => setIsRenaming(false)}
    >
      <View style={styles.renameOverlay}>
        <View style={styles.renameCard}>
          <Text style={styles.renameTitle}>Rename recipe</Text>
          <Text style={styles.renameSubtitle}>
            Change the title of the selected recipe
          </Text>
          <TextInput
            value={renameTitle}
            onChangeText={setRenameTitle}
            placeholder="New title"
            style={styles.renameInput}
            autoFocus
          />
          <View style={styles.renameActions}>
            <Pressable
              style={[styles.renameBtn, styles.renameCancel]}
              onPress={() => setIsRenaming(false)}
            >
              <Text style={styles.renameCancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              style={[styles.renameBtn, styles.renameSave]}
              onPress={async () => {
                if (!renameTarget) return;
                const res = await BookmarkService.renameRecipe(renameTarget.id, renameTitle);
                if (!res.success) {
                  Alert.alert('Error', res.error || 'Could not rename');
                } else {
                  await loadSavedRecipes();
                }
                setIsRenaming(false);
                setRenameTarget(null);
                setRenameTitle('');
              }}
            >
              <Text style={styles.renameSaveText}>Save</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f8f8',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  title: {
    fontSize: 20,
    fontWeight: '600',
    color: '#333',
  },
  closeButton: {
    padding: 4,
  },
  actionButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingHorizontal: 20,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  recipeCount: {
    fontSize: 14,
    color: '#666',
  },
  content: {
    flex: 1,
  },
  centerMessage: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
    paddingVertical: 60,
  },
  loadingText: {
    fontSize: 16,
    color: '#666',
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#333',
    marginTop: 16,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 14,
    color: '#666',
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 20,
  },
  recipesList: {
    padding: 16,
  },
  recipeItem: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 1,
    },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  recipeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  actionIcon: {
    padding: 4,
    marginRight: 4,
  },
  recipeTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '600',
    color: '#333',
  },
  deleteButton: {
    padding: 4,
  },
  recipeDate: {
    fontSize: 12,
    color: '#888',
    marginBottom: 8,
  },
  recipePreview: {
    fontSize: 14,
    color: '#666',
    lineHeight: 20,
  },
  renameOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  renameCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
  },
  renameTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#333',
  },
  renameSubtitle: {
    fontSize: 14,
    color: '#666',
    marginTop: 4,
    marginBottom: 12,
  },
  renameInput: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 16,
    color: '#333',
    backgroundColor: '#fafafa',
  },
  renameActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 12,
    gap: 8,
  },
  renameBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  renameCancel: {
    backgroundColor: '#eee',
  },
  renameSave: {
    backgroundColor: '#2e7d32',
  },
  renameCancelText: {
    color: '#333',
    fontWeight: '600',
  },
  renameSaveText: {
    color: '#fff',
    fontWeight: '600',
  },
});
