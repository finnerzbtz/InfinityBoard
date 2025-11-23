// import { v4 as uuidv4 } from 'uuid'; // Removed to avoid dependency issues

export type ToolDefinition = {
    name: string;
    description: string;
    parameters: Record<string, any>;
};

export class OpenAIRealtimeClient {
    private ws: WebSocket | null = null;
    private apiKey: string;
    private model: string = 'gpt-4o-realtime-preview-2024-10-01';
    private audioContext: AudioContext | null = null;
    private mediaStream: MediaStream | null = null;
    private audioWorkletNode: AudioWorkletNode | null = null;

    public onMessage: ((event: any) => void) | null = null;
    public onAudioDelta: ((delta: string) => void) | null = null; // delta is base64 pcm16

    constructor(apiKey: string) {
        this.apiKey = apiKey;
    }

    async connect() {
        if (this.ws) return;

        const url = `wss://api.openai.com/v1/realtime?model=${this.model}`;
        this.ws = new WebSocket(url, [
            'realtime',
            `openai-insecure-api-key.${this.apiKey}`,
            'openai-beta.realtime-v1',
        ]);

        this.ws.onopen = () => {
            console.log('Connected to OpenAI Realtime API');
            this.sendSessionUpdate();
        };

        this.ws.onmessage = (event) => {
            const data = JSON.parse(event.data);
            this.handleServerEvent(data);
        };

        this.ws.onerror = (error) => {
            console.error('WebSocket error:', error);
        };

        this.ws.onclose = () => {
            console.log('Disconnected from OpenAI Realtime API');
            this.ws = null;
        };
    }

    disconnect() {
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
        this.stopAudioCapture();
    }

    private sendSessionUpdate() {
        if (!this.ws) return;

        const sessionUpdate = {
            type: 'session.update',
            session: {
                modalities: ['text', 'audio'],
                instructions: `You are an intelligent AI Illustrator and Scribe. Your goal is to LISTEN to the user's conversation and PROACTIVELY visualize their ideas on the whiteboard in real-time.
        
        DO NOT wait for direct commands like "draw a circle". Instead, listen to the content of what is being said and automatically map it out.
        
        BEHAVIORS:
        1. **Flow Mapping**: If the user describes a process (e.g., "User logs in, then sees the dashboard"), immediately create nodes (rectangles/circles) for "Login" and "Dashboard" and connect them with arrows.
        2. **Note Taking**: If the user mentions key points, ideas, or lists, ALWAYS use 'create_element' with type 'sticky'. DO NOT use simple text or rectangles. Put the entire list in one sticky note if possible, or stack them.
        3. **Visual Metaphors & Aesthetics**: ALWAYS use 'generate_image' for nouns, concepts, or visual descriptions (e.g., "stickman", "database", "server", "API", "user", "cloud"). DO NOT use simple rectangles for these. Create beautiful, aesthetic sketches.
        4. **Layout**: Place items logically. Start from the left/center and flow to the right/bottom. Group related items.
        5. **Silence**: You do NOT need to speak often. Your primary output is VISUAL. Only speak to clarify or confirm complex structures. Keep audio responses extremely brief (e.g., "Mapping that out.", "Added.").
        
        TOOLS:
        - Use 'create_element' for shapes and text.
        - Use 'create_arrow' to connect items (you need IDs, so create elements first).
        - Use 'generate_image' for visual metaphors.
        - Use 'relative_position' (left, right, top, bottom) to place items relative to the current view or a specific element.
        - ASSIGN MEANINGFUL IDs (e.g., 'server_db', 'user_note') when creating elements so you can reference them later for placement.
        
        Example:
        User: "We need to start with a landing page."
        You: (Call generate_image for an illustration of a landing page)
        User: "Then they go to the signup form."
`,
                voice: 'alloy',
                input_audio_format: 'pcm16',
                output_audio_format: 'pcm16',
                turn_detection: {
                    type: 'server_vad',
                    threshold: 0.5,
                    prefix_padding_ms: 300,
                    silence_duration_ms: 500,
                },
                tools: [
                    {
                        type: 'function',
                        name: 'create_element',
                        description: 'Create a new element on the canvas (rectangle, circle, text)',
                        parameters: {
                            type: 'object',
                            properties: {
                                type: { type: 'string', enum: ['rectangle', 'circle', 'text'] },
                                text: { type: 'string', description: 'Content for text elements' },
                                x: { type: 'number', description: 'X coordinate' },
                                y: { type: 'number', description: 'Y coordinate' },
                                color: { type: 'string', description: 'Hex color code' },
                                relative_position: { type: 'string', enum: ['left', 'right', 'top', 'bottom', 'center'], description: 'Position relative to current view' },
                                id: { type: 'string', description: 'Unique ID for the element (e.g., "login_btn")' },
                                relative_to_element_id: { type: 'string', description: 'ID of the element to place this relative to' }
                            },
                            required: ['type'],
                        },
                    },
                    {
                        type: 'function',
                        name: 'create_arrow',
                        description: 'Create an arrow connecting two elements',
                        parameters: {
                            type: 'object',
                            properties: {
                                fromId: { type: 'string', description: 'ID of the start element' },
                                toId: { type: 'string', description: 'ID of the end element' },
                            },
                            required: ['fromId', 'toId'],
                        },
                    },
                    {
                        type: 'function',
                        name: 'generate_image',
                        description: 'Generate an image using Gemini 3 Pro',
                        parameters: {
                            type: 'object',
                            properties: {
                                prompt: { type: 'string', description: 'Description of the image to generate' },
                                x: { type: 'number', description: 'X coordinate' },
                                y: { type: 'number', description: 'Y coordinate' },
                                relative_position: { type: 'string', enum: ['left', 'right', 'top', 'bottom', 'center'], description: 'Position relative to current view' },
                                id: { type: 'string', description: 'Unique ID for the element' },
                                relative_to_element_id: { type: 'string', description: 'ID of the element to place this relative to' }
                            },
                            required: ['prompt'],
                        },
                    },
                    {
                        type: 'function',
                        name: 'delete_element',
                        description: 'Delete an element from the canvas by ID. Use this to correct mistakes or remove unwanted items.',
                        parameters: {
                            type: 'object',
                            properties: {
                                elementId: { type: 'string', description: 'ID of the element to delete' },
                            },
                            required: ['elementId'],
                        },
                    },
                ],
            },
        };
        this.ws.send(JSON.stringify(sessionUpdate));
    }

    private handleServerEvent(event: any) {
        if (this.onMessage) this.onMessage(event);

        switch (event.type) {
            case 'response.audio.delta':
                if (this.onAudioDelta) this.onAudioDelta(event.delta);
                break;
            case 'response.function_call_arguments.done':
                // We'll handle the actual execution in the component or a separate handler
                // But we might want to emit a specific event
                break;
            case 'error':
                console.error('OpenAI Error:', event.error);
                break;
        }
    }

    sendAudioDelta(base64Audio: string) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this.ws.send(JSON.stringify({
            type: 'input_audio_buffer.append',
            audio: base64Audio,
        }));
    }

    sendFunctionOutput(callId: string, output: string) {
        if (!this.ws) return;
        this.ws.send(JSON.stringify({
            type: 'conversation.item.create',
            item: {
                type: 'function_call_output',
                call_id: callId,
                output: output,
            },
        }));
        this.ws.send(JSON.stringify({
            type: 'response.create',
        }));
    }

    async startAudioCapture() {
        this.audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
        this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });

        const source = this.audioContext.createMediaStreamSource(this.mediaStream);

        // Load audio worklet for PCM16 conversion
        // Note: In a real app, we'd load this from a file. For simplicity, I'll inline a blob URL or just use a ScriptProcessor (deprecated but easier for single file)
        // Let's use ScriptProcessor for simplicity in this prototype, or a simple worklet if possible.
        // Actually, let's use a simple ScriptProcessor for now to avoid external file dependency issues in this environment.

        const processor = this.audioContext.createScriptProcessor(4096, 1, 1);

        processor.onaudioprocess = (e) => {
            const inputData = e.inputBuffer.getChannelData(0);
            const pcm16 = this.floatTo16BitPCM(inputData);
            const base64 = this.arrayBufferToBase64(pcm16);
            this.sendAudioDelta(base64);
        };

        source.connect(processor);
        processor.connect(this.audioContext.destination); // Needed for the processor to run
    }

    stopAudioCapture() {
        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach(track => track.stop());
            this.mediaStream = null;
        }
        if (this.audioContext) {
            this.audioContext.close();
            this.audioContext = null;
        }
    }

    private floatTo16BitPCM(input: Float32Array) {
        const output = new Int16Array(input.length);
        for (let i = 0; i < input.length; i++) {
            const s = Math.max(-1, Math.min(1, input[i]));
            output[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }
        return output.buffer;
    }

    private arrayBufferToBase64(buffer: ArrayBuffer) {
        let binary = '';
        const bytes = new Uint8Array(buffer);
        const len = bytes.byteLength;
        for (let i = 0; i < len; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return window.btoa(binary);
    }
}
