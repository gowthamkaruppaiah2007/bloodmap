import { supabase } from "@/integrations/supabase/client";

/**
 * Resizes and compresses an image File using HTML Canvas.
 * Returns a high-quality, lightweight JPEG base64 Data URL.
 */
export async function compressAndResizeImage(
  file: File,
  maxDimension: number = 400,
  quality: number = 0.85,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (!width || !height) {
          return reject(new Error("Invalid image file."));
        }

        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");
        if (!ctx) {
          if (typeof e.target?.result === "string") {
            return resolve(e.target.result);
          }
          return reject(new Error("Could not read image data."));
        }

        // Draw image smooth
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, width, height);

        // Convert canvas to compressed data URL
        const compressedDataUrl = canvas.toDataURL("image/jpeg", quality);
        resolve(compressedDataUrl);
      };
      img.onerror = () => reject(new Error("Failed to load image file."));
      if (typeof e.target?.result === "string") {
        img.src = e.target.result;
      } else {
        reject(new Error("Unsupported image format."));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.readAsDataURL(file);
  });
}

/**
 * Uploads avatar image file or data URL to Supabase Storage 'avatars' bucket.
 * If storage bucket is not configured, seamlessly falls back to storing compressed data URL.
 */
export async function processAndUploadAvatar(userId: string, file: File): Promise<string> {
  // 1. Compress image client-side first
  const compressedDataUrl = await compressAndResizeImage(file, 400, 0.85);

  try {
    // 2. Try Supabase Storage upload
    const filePath = `${userId}/avatar_${Date.now()}.jpg`;

    // Convert data URL to Blob for storage upload
    const response = await fetch(compressedDataUrl);
    const blob = await response.blob();

    const { data: uploadData, error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(filePath, blob, {
        cacheControl: "3600",
        upsert: true,
        contentType: "image/jpeg",
      });

    if (uploadError) {
      console.warn("Supabase storage upload failed, using Data URL fallback:", uploadError.message);
    } else if (uploadData?.path) {
      const { data: urlData } = supabase.storage.from("avatars").getPublicUrl(uploadData.path);

      if (urlData?.publicUrl) {
        return urlData.publicUrl;
      }
    }
  } catch (err) {
    console.warn("Supabase storage upload fallback to Data URL:", err);
  }

  // Fallback to client-side compressed data URL
  return compressedDataUrl;
}
