// services/downloadservice.ts
// TESTING THAT I CAN COMMIT-ANGEL
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

export class DownloadService {
  static async downloadContent(content: string) {
    try {
      // Nombre del archivo (puedes personalizarlo)
      const fileName = `recipe-${Date.now()}.txt`;
      const fileUri = FileSystem.cacheDirectory + fileName;

      // Guardar el texto en un archivo temporal
      await FileSystem.writeAsStringAsync(fileUri, content);

      // Intentar compartir el archivo
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri);
        return { success: true, fileName };
      } else {
        console.warn('Sharing is not available on this device');
        return { success: false, error: 'Sharing not available' };
      }
    } catch (error: unknown) {
      console.error('Error downloading file:', error);
      return { success: false, error: (error as Error).message || 'Unknown error' };
    }
  }

  // Comprobar si el texto parece una receta o plan de dieta
  static isRecipeOrDietPlan(text: string) {
    const keywords = ['recipe', 'ingredients', 'diet plan', 'calories'];
    return keywords.some(keyword =>
      text.toLowerCase().includes(keyword.toLowerCase())
    );
  }
}
