import fs from 'fs';
import path from 'path';
import https from 'https';

// Simple fetch polyfill for older node versions if needed, but Node 18+ has fetch.
// Assuming Node 18+ environment.

const envPath = path.resolve(process.cwd(), '.env');
const envContent = fs.readFileSync(envPath, 'utf-8');
const match = envContent.match(/VITE_GEMINI_API_KEY=(.*)/);
const apiKey = match ? match[1].trim() : null;

if (!apiKey) {
    console.error('No API Key found in .env');
    process.exit(1);
}

console.log('Testing with API Key:', apiKey.substring(0, 10) + '...');

async function testEndpoint(name, url, payload) {
    console.log(`\n--- Testing ${name} ---`);
    console.log('URL:', url);
    // console.log('Payload:', JSON.stringify(payload, null, 2));

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        console.log('Status:', response.status, response.statusText);
        const text = await response.text();

        if (!response.ok) {
            console.log('Error Body:', text.substring(0, 500)); // Truncate error
            return false;
        }

        try {
            const data = JSON.parse(text);
            console.log('Success! Response keys:', Object.keys(data));

            // Check for image data
            if (data.predictions?.[0]?.bytesBase64) {
                console.log('Found bytesBase64 in predictions!');
                return true;
            }
            if (data.candidates?.[0]?.content?.parts?.[0]?.inline_data) {
                console.log('Found inline_data in candidates!');
                return true;
            }
            if (data.candidates?.[0]?.content?.parts?.[0]?.text) {
                console.log('Found text in candidates (maybe not an image?):', data.candidates[0].content.parts[0].text.substring(0, 100));
            }

            console.log('Full Response structure:', JSON.stringify(data, null, 2).substring(0, 500));
        } catch (e) {
            console.log('Could not parse JSON:', text.substring(0, 200));
        }
    } catch (e) {
        console.error('Fetch failed:', e.message);
    }
    return false;
}

async function runTests() {
    const prompt = "A cute robot drawing";

    // Test 1: gemini-3-pro-image-preview with generateContent (Gemini style)
    await testEndpoint(
        'Gemini 3 Pro (generateContent)',
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro-image-preview:generateContent?key=${apiKey}`,
        {
            contents: [{ parts: [{ text: prompt }] }]
        }
    );

    // Test 2: gemini-3-pro-image-preview with predict (Imagen style)
    await testEndpoint(
        'Gemini 3 Pro (predict)',
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro-image-preview:predict?key=${apiKey}`,
        {
            instances: [{ prompt: prompt }],
            parameters: { sampleCount: 1 }
        }
    );

    // Test 3: imagen-3.0-generate-001 with predict (Standard Imagen)
    await testEndpoint(
        'Imagen 3 (predict)',
        `https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-001:predict?key=${apiKey}`,
        {
            instances: [{ prompt: prompt }],
            parameters: { sampleCount: 1 }
        }
    );
}

runTests();
