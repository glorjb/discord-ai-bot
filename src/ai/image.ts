import { GoogleGenAI } from "@google/genai";

export type ImageAspectRatio = "square" | "landscape" | "portrait";

export interface GeneratedImage {
  buffer: Buffer;
  filename: string;
  provider: string;
}

const DIMENSIONS: Record<ImageAspectRatio, { width: number; height: number }> =
  {
    square: { width: 1024, height: 1024 },
    landscape: { width: 1280, height: 720 },
    portrait: { width: 720, height: 1280 },
  };

async function generateWithPollinations(
  prompt: string,
  aspect: ImageAspectRatio
): Promise<GeneratedImage> {
  const { width, height } = DIMENSIONS[aspect];
  const seed = Math.floor(Math.random() * 1_000_000_000);
  const url =
    `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}` +
    `?width=${width}&height=${height}&nologo=true&seed=${seed}`;

  const response = await fetch(url, {
    signal: AbortSignal.timeout(45_000),
  });

  if (!response.ok) {
    throw new Error(
      `Pollinations image request failed with HTTP ${response.status}`
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.length === 0) {
    throw new Error("Pollinations returned an empty image.");
  }

  const contentType = response.headers.get("content-type") ?? "";
  const ext = contentType.includes("png") ? "png" : "jpg";

  return {
    buffer,
    filename: `imagine.${ext}`,
    provider: "Pollinations AI",
  };
}

async function generateWithGemini(prompt: string): Promise<GeneratedImage> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY for Gemini image generation.");
  }

  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash-image",
    contents: prompt,
    config: {
      responseModalities: ["IMAGE"],
    },
  });

  const parts = response.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    if (part.inlineData?.data) {
      const mime = part.inlineData.mimeType ?? "image/png";
      const ext = mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : "png";
      return {
        buffer: Buffer.from(part.inlineData.data, "base64"),
        filename: `imagine.${ext}`,
        provider: "Gemini Image",
      };
    }
  }

  throw new Error("Gemini did not return image data.");
}

export async function generateImage(
  prompt: string,
  aspect: ImageAspectRatio = "square"
): Promise<GeneratedImage> {
  const cleaned = prompt.trim();
  if (!cleaned) {
    throw new Error("Prompt cannot be empty.");
  }

  const preferred = (process.env.IMAGE_PROVIDER ?? "pollinations").toLowerCase();

  if (preferred === "gemini") {
    try {
      return await generateWithGemini(cleaned);
    } catch (err) {
      console.warn(
        "[AI] Gemini image generation failed, falling back to Pollinations:",
        err
      );
      return await generateWithPollinations(cleaned, aspect);
    }
  }

  return await generateWithPollinations(cleaned, aspect);
}
