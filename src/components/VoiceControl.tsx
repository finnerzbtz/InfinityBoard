import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Activity } from 'lucide-react';
import { OpenAIRealtimeClient } from '../lib/openai-realtime';
import { cn } from '../lib/utils';

interface VoiceControlProps {
    onToolCall: (name: string, args: any) => Promise<string>;
    apiKey?: string; // Optional, can be passed or read from env
}

export function VoiceControl({ onToolCall, apiKey }: VoiceControlProps) {
    const [isListening, setIsListening] = useState(false);
    const [isConnected, setIsConnected] = useState(false);
    const [volume, setVolume] = useState(0);
    const clientRef = useRef<OpenAIRealtimeClient | null>(null);
    const audioContextRef = useRef<AudioContext | null>(null);
    const nextStartTimeRef = useRef<number>(0);

    useEffect(() => {
        // Initialize AudioContext for playback
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });

        return () => {
            clientRef.current?.disconnect();
            audioContextRef.current?.close();
        };
    }, []);

    const onToolCallRef = useRef(onToolCall);

    useEffect(() => {
        onToolCallRef.current = onToolCall;
    }, [onToolCall]);

    const toggleListening = async () => {
        if (isListening) {
            clientRef.current?.disconnect();
            setIsListening(false);
            setIsConnected(false);
        } else {
            const key = apiKey || import.meta.env.VITE_OPENAI_API_KEY;
            if (!key) {
                alert('Please provide an OpenAI API Key');
                return;
            }

            const client = new OpenAIRealtimeClient(key);
            clientRef.current = client;

            client.onMessage = (event) => {
                if (event.type === 'response.function_call_arguments.done') {
                    const { call_id, name, arguments: argsStr } = event;
                    try {
                        const args = JSON.parse(argsStr);
                        console.log('Calling tool:', name, args);
                        // Use ref to get the latest callback with fresh state (closures)
                        onToolCallRef.current(name, args).then((output) => {
                            client.sendFunctionOutput(call_id, output);
                        });
                    } catch (e) {
                        console.error('Error parsing function args:', e);
                    }
                }
            };

            client.onAudioDelta = (delta) => {
                playAudioDelta(delta);
            };

            try {
                await client.connect();
                await client.startAudioCapture();
                setIsConnected(true);
                setIsListening(true);
            } catch (e) {
                console.error('Failed to connect:', e);
                alert('Failed to connect to OpenAI Realtime API');
            }
        }
    };

    const playAudioDelta = (base64Delta: string) => {
        if (!audioContextRef.current) return;

        const binary = window.atob(base64Delta);
        const len = binary.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        const pcm16 = new Int16Array(bytes.buffer);
        const float32 = new Float32Array(pcm16.length);
        for (let i = 0; i < pcm16.length; i++) {
            float32[i] = pcm16[i] / 0x8000;
        }

        const buffer = audioContextRef.current.createBuffer(1, float32.length, 24000);
        buffer.getChannelData(0).set(float32);

        const source = audioContextRef.current.createBufferSource();
        source.buffer = buffer;
        source.connect(audioContextRef.current.destination);

        const currentTime = audioContextRef.current.currentTime;
        const startTime = Math.max(currentTime, nextStartTimeRef.current);
        source.start(startTime);
        nextStartTimeRef.current = startTime + buffer.duration;
    };

    return (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-4 bg-white p-2 rounded-full shadow-xl border border-gray-200">
            <button
                onClick={toggleListening}
                className={cn(
                    "p-4 rounded-full transition-all duration-300",
                    isListening
                        ? "bg-red-500 text-white hover:bg-red-600 shadow-[0_0_15px_rgba(239,68,68,0.5)]"
                        : "bg-blue-600 text-white hover:bg-blue-700"
                )}
            >
                {isListening ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
            </button>

            {isListening && (
                <div className="flex items-center gap-2 px-4">
                    <Activity className="w-5 h-5 text-green-500 animate-pulse" />
                    <span className="text-sm font-medium text-gray-600">
                        {isConnected ? 'Listening...' : 'Connecting...'}
                    </span>
                </div>
            )}
        </div>
    );
}
