import AsyncStorage from '@react-native-async-storage/async-storage';
import { getSession } from './session';
import { apiDeleteRecipe, apiListRecipes, apiSaveRecipe, apiUpdateRecipe } from './api';

export interface SavedRecipe {
  id: string;
  title: string;
  content: string;
  savedAt: string;
}

class BookmarkService {
  private static readonly SAVED_RECIPES_KEY = '@saved_recipes';

  // Obtener todas las recetas guardadas (API primero, AsyncStorage como respaldo)
  static async getSavedRecipes(): Promise<SavedRecipe[]> {
    try {
      const { householdId } = await getSession();
      const res = await apiListRecipes(householdId);
      if (res.ok) {
        const mapped: SavedRecipe[] = (res.data.recipes || []).map((r) => ({
          id: r._id,
          title: r.title,
          content: r.content,
          savedAt: r.savedAt,
        }));
        // Sincroniza cache local
        await AsyncStorage.setItem(this.SAVED_RECIPES_KEY, JSON.stringify(mapped));
        return mapped;
      }
    } catch (_) {
      // ignorar y usar cache local
    }
    try {
      const savedRecipesJson = await AsyncStorage.getItem(this.SAVED_RECIPES_KEY);
      if (!savedRecipesJson) return [];
      return JSON.parse(savedRecipesJson);
    } catch (error) {
      console.error('Error loading saved recipes:', error);
      return [];
    }
  }

  // Guardar una receta (evita duplicados por título)
  static async saveRecipe(title: string, content: string): Promise<{ success: boolean; error?: string }> {
    try {
      const { householdId, userId } = await getSession();

      const existing = await this.getSavedRecipes();
      if (existing.some((r) => r.title === title)) {
        return { success: false, error: 'Esta receta ya está guardada' };
      }

      const apiRes = await apiSaveRecipe({ householdId, title, content, userId });
      if (apiRes.ok) {
        const saved: SavedRecipe = {
          id: apiRes.data.recipe._id,
          title: apiRes.data.recipe.title,
          content: apiRes.data.recipe.content,
          savedAt: apiRes.data.recipe.savedAt,
        };
        const updated = [...existing, saved];
        await AsyncStorage.setItem(this.SAVED_RECIPES_KEY, JSON.stringify(updated));
        return { success: true };
      }

      // Respaldo local si API falla
      const localRecipe: SavedRecipe = {
        id: Date.now().toString(),
        title,
        content,
        savedAt: new Date().toISOString(),
      };
      const updated = [...existing, localRecipe];
      await AsyncStorage.setItem(this.SAVED_RECIPES_KEY, JSON.stringify(updated));
      return { success: true };
    } catch (error) {
      console.error('Error saving recipe:', error);
      return { success: false, error: 'Error al guardar la receta' };
    }
  }

  // Eliminar una receta por ID
  static async deleteRecipe(recipeId: string): Promise<{ success: boolean; error?: string }> {
    try {
      const { householdId } = await getSession();
      await apiDeleteRecipe(householdId, recipeId);
      // De todas formas, sincroniza local
      const existing = await this.getSavedRecipes();
      const updated = existing.filter((r) => r.id !== recipeId);
      await AsyncStorage.setItem(this.SAVED_RECIPES_KEY, JSON.stringify(updated));
      return { success: true };
    } catch (error) {
      console.error('Error deleting recipe:', error);
      return { success: false, error: 'Error al eliminar la receta' };
    }
  }

  // Renombrar una receta por ID (evita duplicados de título)
  static async renameRecipe(recipeId: string, newTitle: string): Promise<{ success: boolean; error?: string }> {
    try {
      const title = (newTitle || '').trim();
      if (!title) return { success: false, error: 'Título inválido' };

      const { householdId } = await getSession();
      const existing = await this.getSavedRecipes();
      const conflict = existing.find((r) => r.title === title && r.id !== recipeId);
      if (conflict) return { success: false, error: 'Ya existe una receta con ese título' };

      // Si el ID no parece un ObjectId, es una receta local: actualiza solo el caché
      const isObjectId = /^[0-9a-fA-F]{24}$/.test(String(recipeId));
      if (!isObjectId) {
        const updatedLocal = existing.map((r) => (r.id === recipeId ? { ...r, title } : r));
        await AsyncStorage.setItem(this.SAVED_RECIPES_KEY, JSON.stringify(updatedLocal));
        return { success: true };
      }

      const res = await apiUpdateRecipe({ householdId, id: recipeId, title });
      if (!res.ok) {
        // Si el backend no encuentra la receta (p.ej., receta guardada localmente), aplica fallback local
        if ((res as any).status === 404) {
          const updatedLocal = existing.map((r) => (r.id === recipeId ? { ...r, title } : r));
          await AsyncStorage.setItem(this.SAVED_RECIPES_KEY, JSON.stringify(updatedLocal));
          return { success: true };
        }
        return { success: false, error: res.error || 'No se pudo renombrar' };
      }

      const updated = existing.map((r) => (r.id === recipeId ? { ...r, title } : r));
      await AsyncStorage.setItem(this.SAVED_RECIPES_KEY, JSON.stringify(updated));
      return { success: true };
    } catch (error) {
      console.error('Error renaming recipe:', error);
      return { success: false, error: 'Error al renombrar la receta' };
    }
  }

  // Verificar si una receta está guardada (por título)
  static async isRecipeSaved(title: string): Promise<boolean> {
    try {
      const savedRecipes = await this.getSavedRecipes();
      return savedRecipes.some((recipe) => recipe.title === title);
    } catch (error) {
      console.error('Error checking if recipe is saved:', error);
      return false;
    }
  }

  // Obtener una receta por título
  static async getRecipeByTitle(title: string): Promise<SavedRecipe | null> {
    try {
      const savedRecipes = await this.getSavedRecipes();
      return savedRecipes.find((recipe) => recipe.title === title) || null;
    } catch (error) {
      console.error('Error getting recipe by title:', error);
      return null;
    }
  }

  // Limpiar todas las recetas guardadas
  static async clearAllRecipes(): Promise<{ success: boolean; error?: string }> {
    try {
      await AsyncStorage.removeItem(this.SAVED_RECIPES_KEY);
      return { success: true };
    } catch (error) {
      console.error('Error clearing all recipes:', error);
      return { success: false, error: 'Error al limpiar las recetas' };
    }
  }

  // Contar el número de recetas guardadas
  static async getRecipeCount(): Promise<number> {
    try {
      const savedRecipes = await this.getSavedRecipes();
      return savedRecipes.length;
    } catch (error) {
      console.error('Error getting recipe count:', error);
      return 0;
    }
  }
}

export { BookmarkService };
