export async function generateImage(prompt: string, apiKey: string): Promise<string> {
  const start = performance.now();
  console.log(`[Gemini] Starting image generation for prompt: "${prompt}"`);

  // Using Imagen 4.0 Fast as requested
  const url = `https://generativelanguage.googleapis.com/v1beta/models/imagen-4.0-fast-generate-001:predict?key=${apiKey}`;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        instances: [{
          prompt: `Sketchy whiteboard illustration of: ${prompt}. Minimalist, thick black marker lines, pure white background.`
        }],
        parameters: {
          sampleCount: 1,
          aspectRatio: "1:1"
        }
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('[Gemini] API Error:', errorText);
      throw new Error(`Gemini API Error: ${response.statusText}`);
    }

    const data = await response.json();
    const end = performance.now();
    console.log(`[Gemini] API call completed in ${((end - start) / 1000).toFixed(2)}s`);

    // Check for image data in the response (Imagen format)
    if (data.predictions && data.predictions[0]?.bytesBase64Encoded) {
      return `data:image/png;base64,${data.predictions[0].bytesBase64Encoded}`;
    }

    // Check for image data in the response (Gemini format fallback)
    if (data.candidates && data.candidates[0]?.content?.parts) {
      const part = data.candidates[0].content.parts.find((p: any) => p.inlineData);
      if (part) {
        return `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`;
      }
    }

    throw new Error('No image data in response');

  } catch (e) {
    console.error('[Gemini] Image generation failed:', e);
    // Fallback to placehold.co
    const encodedPrompt = encodeURIComponent(prompt);
    return `https://placehold.co/400x400?text=${encodedPrompt}`;
  }
}
