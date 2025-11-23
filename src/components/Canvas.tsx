import React, { useState, useRef, useEffect, useCallback } from 'react';
import { cn } from '../lib/utils';
import { Pencil, MousePointer2, Image as ImageIcon, Undo2, Redo2, Minus, Plus, Download, Upload, Type, ArrowUp, ArrowDown } from 'lucide-react';
import { VoiceControl } from './VoiceControl';
import { generateImage } from '../lib/gemini';
import { removeWhiteBackground } from '../lib/image-processing';

type Point = { x: number; y: number };
type Path = { points: Point[]; color: string; strokeWidth: number; isArrow?: boolean };
type Tool = 'select' | 'pen' | 'eraser' | 'rectangle' | 'circle' | 'sticky' | 'text';
type ElementType = 'image' | 'rectangle' | 'circle' | 'sticky' | 'text' | 'arrow';

interface CanvasElement {
    id: string;
    type: ElementType;
    x: number;
    y: number;
    width: number;
    height: number;
    src?: string; // For images
    color?: string; // For shapes/stickies/text
    text?: string; // For stickies/text
    fontSize?: number; // For text
    fontFamily?: string; // For text
    points?: Point[]; // For arrows
}

const COLORS = ['#000000', '#ef4444', '#22c55e', '#3b82f6'];
const FONTS = [
    { id: 'sans', name: 'Sans', value: 'ui-sans-serif, system-ui, sans-serif' },
    { id: 'serif', name: 'Serif', value: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif' },
    { id: 'mono', name: 'Mono', value: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' },
];

const GRID_LIMIT = 2500;

const clamp = (val: number, min: number, max: number) => Math.min(Math.max(val, min), max);

export const Canvas = () => {
    const [tool, setTool] = useState<Tool>('pen');
    const [color, setColor] = useState('#000000');
    const [strokeWidth, setStrokeWidth] = useState(4);
    const [fontSize, setFontSize] = useState(24);
    const [fontFamily, setFontFamily] = useState('sans');
    const [paths, setPaths] = useState<Path[]>([]);
    const [elements, setElements] = useState<CanvasElement[]>([]);
    const [currentPath, setCurrentPath] = useState<Point[]>([]);
    const [currentElement, setCurrentElement] = useState<CanvasElement | null>(null);
    const [scale, setScale] = useState(1);
    const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
    const [isPanning, setIsPanning] = useState(false);
    const [isDrawing, setIsDrawing] = useState(false);
    const [draggingImageId, setDraggingImageId] = useState<string | null>(null);
    const [resizingImageId, setResizingImageId] = useState<string | null>(null);
    const [selectedImageId, setSelectedImageId] = useState<string | null>(null);

    // History for Undo/Redo
    const [history, setHistory] = useState<{ paths: Path[], elements: CanvasElement[] }[]>([]);
    const [historyStep, setHistoryStep] = useState(-1);

    const containerRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const loadInputRef = useRef<HTMLInputElement>(null);
    const lastMousePos = useRef<Point>({ x: 0, y: 0 });
    // Ref to track the latest element added, even before state updates
    const latestElementRef = useRef<CanvasElement | null>(null);

    const initialImageDims = useRef<{ x: number, y: number, width: number, height: number } | null>(null);

    // Prevent default browser behavior for drag and drop
    useEffect(() => {
        const preventDefault = (e: Event) => e.preventDefault();
        document.addEventListener('dragover', preventDefault);
        document.addEventListener('drop', preventDefault);
        return () => {
            document.removeEventListener('dragover', preventDefault);
            document.removeEventListener('drop', preventDefault);
        };
    }, []);

    const addToHistory = useCallback(() => {
        const newHistory = history.slice(0, historyStep + 1);
        newHistory.push({ paths, elements });
        setHistory(newHistory);
        setHistoryStep(newHistory.length - 1);
    }, [history, historyStep, paths, elements]);

    // Initial history state
    useEffect(() => {
        if (history.length === 0) {
            addToHistory();
        }
    }, [addToHistory, history.length]);

    // Handle Delete/Backspace key
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            // Check if we are editing text
            const isEditingText = document.activeElement?.tagName === 'TEXTAREA' || document.activeElement?.tagName === 'INPUT';

            if (isEditingText) return; // Don't delete element if editing text
            if (tool !== 'select') return; // Only allow deletion in select mode

            if ((e.key === 'Delete' || e.key === 'Backspace') && selectedImageId) {
                setElements(prev => prev.filter(el => el.id !== selectedImageId));
                setSelectedImageId(null);
                setTimeout(addToHistory, 0);
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [selectedImageId, addToHistory, tool]);

    const undo = () => {
        if (historyStep > 0) {
            const prev = history[historyStep - 1];
            setPaths(prev.paths);
            setElements(prev.elements);
            setHistoryStep(prev => prev - 1);
        }
    };

    const redo = () => {
        if (historyStep < history.length - 1) {
            const next = history[historyStep + 1];
            setPaths(next.paths);
            setElements(next.elements);
            setHistoryStep(prev => prev + 1);
        }
    };

    const bringForward = () => {
        if (!selectedImageId) return;
        setElements(prev => {
            const index = prev.findIndex(el => el.id === selectedImageId);
            if (index === -1 || index === prev.length - 1) return prev;
            const newElements = [...prev];
            [newElements[index], newElements[index + 1]] = [newElements[index + 1], newElements[index]];
            return newElements;
        });
        setTimeout(addToHistory, 0);
    };

    const sendBackward = () => {
        if (!selectedImageId) return;
        setElements(prev => {
            const index = prev.findIndex(el => el.id === selectedImageId);
            if (index === -1 || index === 0) return prev;
            const newElements = [...prev];
            [newElements[index], newElements[index - 1]] = [newElements[index - 1], newElements[index]];
            return newElements;
        });
        setTimeout(addToHistory, 0);
    };

    const getMousePos = (e: React.MouseEvent) => {
        return { x: e.clientX, y: e.clientY };
    };

    const getCanvasPos = (e: React.MouseEvent) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return { x: 0, y: 0 };
        return {
            x: (e.clientX - rect.left - offset.x) / scale,
            y: (e.clientY - rect.top - offset.y) / scale
        };
    };

    const handleMouseDown = (e: React.MouseEvent) => {
        if (resizingImageId) return;
        if (draggingImageId) return;

        if (e.target === containerRef.current || (e.target as HTMLElement).tagName === 'svg') {
            setSelectedImageId(null);
        }

        if (e.button === 1 || tool === 'select') {
            setIsPanning(true);
            lastMousePos.current = getMousePos(e);
        } else if (tool === 'pen') {
            setIsDrawing(true);
            const pos = getCanvasPos(e);
            setCurrentPath([pos]);
        } else if (tool === 'eraser') {
            setIsDrawing(true); // Reuse isDrawing for eraser dragging
            eraseItems(e);
        } else if (['rectangle', 'circle', 'sticky'].includes(tool)) {
            setIsDrawing(true);
            const pos = getCanvasPos(e);
            setCurrentElement({
                id: Math.random().toString(36).substr(2, 9),
                type: tool as ElementType,
                x: pos.x,
                y: pos.y,
                width: 0,
                height: 0,
                color: tool === 'sticky' ? '#fef3c7' : color, // Default sticky color
                text: tool === 'sticky' ? '' : undefined
            });
        } else if (tool === 'text') {
            const pos = getCanvasPos(e);
            const newElement: CanvasElement = {
                id: Math.random().toString(36).substr(2, 9),
                type: 'text',
                x: pos.x,
                y: pos.y,
                width: 200, // Default width
                height: 50, // Default height
                color: color,
                text: '',
                fontSize: fontSize,
                fontFamily: fontFamily
            };
            setElements(prev => [...prev, newElement]);
            setSelectedImageId(newElement.id);
            // setTool('select'); // Keep in text mode to allow typing immediately
            setTimeout(addToHistory, 0);
        }
    };

    const eraseItems = (e: React.MouseEvent) => {
        const pos = getCanvasPos(e);
        const eraserRadius = 10 / scale; // Adjust radius based on scale

        // Erase paths
        setPaths(prev => prev.filter(path => {
            // Check if any point in the path is close to the eraser
            // This is a simple approximation. For better accuracy, we'd check line segments.
            return !path.points.some(p => Math.hypot(p.x - pos.x, p.y - pos.y) < eraserRadius);
        }));

        // Erase elements
        setElements(prev => prev.filter(el => {
            return !(
                pos.x >= el.x && pos.x <= el.x + el.width &&
                pos.y >= el.y && pos.y <= el.y + el.height
            );
        }));
    };

    const handleMouseMove = (e: React.MouseEvent) => {
        if (resizingImageId && initialImageDims.current) {
            // Standard resizing logic for other elements...
            const screenPos = getMousePos(e);
            const dx = (screenPos.x - lastMousePos.current.x) / scale;
            const dy = (screenPos.y - lastMousePos.current.y) / scale;

            setElements(prev => prev.map(el => {
                if (el.id === resizingImageId) {
                    return {
                        ...el,
                        width: Math.max(20, el.width + dx),
                        height: Math.max(20, el.height + dy)
                    };
                }
                return el;
            }));
            lastMousePos.current = screenPos;

        } else if (resizingImageId && (resizingImageId.endsWith('-start') || resizingImageId.endsWith('-end'))) {
            // Arrow endpoint dragging
            const screenPos = getMousePos(e);
            const dx = (screenPos.x - lastMousePos.current.x) / scale;
            const dy = (screenPos.y - lastMousePos.current.y) / scale;
            const elementId = resizingImageId.split('-')[0];
            const isStart = resizingImageId.endsWith('-start');

            setElements(prev => prev.map(el => {
                if (el.id === elementId && el.points) {
                    const newPoints = [...el.points];
                    const pointIdx = isStart ? 0 : 1;

                    // Update the specific point relative to current x,y
                    // Actually, since we are moving a point, we might need to update x,y (bounding box) too
                    // But for simplicity, let's just update the point relative to the box first, 
                    // then re-calculate box?
                    // Easier: Update the point in absolute terms, then re-normalize.

                    const absX = el.x + newPoints[pointIdx].x + dx;
                    const absY = el.y + newPoints[pointIdx].y + dy;

                    const otherPointIdx = isStart ? 1 : 0;
                    const otherAbsX = el.x + newPoints[otherPointIdx].x;
                    const otherAbsY = el.y + newPoints[otherPointIdx].y;

                    const minX = Math.min(absX, otherAbsX);
                    const minY = Math.min(absY, otherAbsY);
                    const width = Math.abs(absX - otherAbsX);
                    const height = Math.abs(absY - otherAbsY);

                    return {
                        ...el,
                        x: minX,
                        y: minY,
                        width: Math.max(20, width),
                        height: Math.max(20, height),
                        points: isStart
                            ? [{ x: absX - minX, y: absY - minY }, { x: otherAbsX - minX, y: otherAbsY - minY }]
                            : [{ x: otherAbsX - minX, y: otherAbsY - minY }, { x: absX - minX, y: absY - minY }]
                    };
                }
                return el;
            }));
            lastMousePos.current = screenPos;

        } else if (draggingImageId) {
            const screenPos = getMousePos(e);
            const dx = (screenPos.x - lastMousePos.current.x) / scale;
            const dy = (screenPos.y - lastMousePos.current.y) / scale;

            setElements(prev => prev.map(el => {
                if (el.id === draggingImageId) {
                    return { ...el, x: el.x + dx, y: el.y + dy };
                }
                return el;
            }));
            lastMousePos.current = screenPos;

        } else if (isPanning) {
            const currentPos = getMousePos(e);
            const dx = currentPos.x - lastMousePos.current.x;
            const dy = currentPos.y - lastMousePos.current.y;
            setOffset(prev => ({ x: prev.x + dx, y: prev.y + dy }));
            lastMousePos.current = currentPos;
        } else if (isDrawing) {
            if (tool === 'pen') {
                const pos = getCanvasPos(e);
                setCurrentPath(prev => [...prev, pos]);
            } else if (tool === 'eraser') {
                eraseItems(e);
            } else if (currentElement) {
                const pos = getCanvasPos(e);
                setCurrentElement(prev => {
                    if (!prev) return null;
                    return {
                        ...prev,
                        width: pos.x - prev.x,
                        height: pos.y - prev.y
                    };
                });
            }
        }
    };

    const handleMouseUp = () => {
        const wasDrawing = isDrawing;
        const wasDragging = draggingImageId !== null;
        const wasResizing = resizingImageId !== null;

        setIsPanning(false);
        setDraggingImageId(null);
        setResizingImageId(null);
        initialImageDims.current = null;

        if (isDrawing) {
            setIsDrawing(false);
            if (tool === 'pen' && currentPath.length > 1) {
                setPaths(prev => [...prev, { points: currentPath, color, strokeWidth }]);
            } else if (currentElement) {
                // Normalize dimensions (handle negative width/height)
                const normalizedElement = {
                    ...currentElement,
                    x: currentElement.width < 0 ? currentElement.x + currentElement.width : currentElement.x,
                    y: currentElement.height < 0 ? currentElement.y + currentElement.height : currentElement.y,
                    width: Math.abs(currentElement.width),
                    height: Math.abs(currentElement.height)
                };

                if (normalizedElement.width > 5 && normalizedElement.height > 5) {
                    setElements(prev => [...prev, normalizedElement]);
                }
                setCurrentElement(null);
            }
            setCurrentPath([]);
        }

        if (wasDrawing || wasDragging || wasResizing) {
            setTimeout(addToHistory, 0);
        }
    };

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const onWheel = (e: WheelEvent) => {
            e.preventDefault();

            if (e.ctrlKey || e.metaKey) {
                // Zoom (Pinch)
                const zoomSensitivity = 0.01;
                const delta = -e.deltaY * zoomSensitivity;
                setScale(s => Math.min(Math.max(0.1, s + delta), 5));
            } else {
                // Pan (Scroll)
                setOffset(prev => ({
                    x: prev.x - e.deltaX,
                    y: prev.y - e.deltaY
                }));
            }
        };

        container.addEventListener('wheel', onWheel, { passive: false });

        return () => {
            container.removeEventListener('wheel', onWheel);
        };
    }, []);

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files);
        processFiles(files, e.clientX, e.clientY);
    };

    const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files) {
            const rect = containerRef.current?.getBoundingClientRect();
            const x = rect ? rect.width / 2 + rect.left : window.innerWidth / 2;
            const y = rect ? rect.height / 2 + rect.top : window.innerHeight / 2;
            processFiles(Array.from(e.target.files), x, y);
        }
    };

    const processFiles = (files: File[], clientX: number, clientY: number) => {
        const imageFiles = files.filter(file => file.type.startsWith('image/'));
        if (imageFiles.length === 0) return;

        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;

        const dropX = (clientX - rect.left - offset.x) / scale;
        const dropY = (clientY - rect.top - offset.y) / scale;

        let processedCount = 0;
        const newElements: CanvasElement[] = [];

        imageFiles.forEach(file => {
            const reader = new FileReader();
            reader.onload = (event) => {
                const src = event.target?.result as string;
                const img = new Image();
                img.onload = () => {
                    let width = img.width;
                    let height = img.height;
                    const maxSize = 500;
                    if (width > maxSize || height > maxSize) {
                        const ratio = Math.min(maxSize / width, maxSize / height);
                        width *= ratio;
                        height *= ratio;
                    }

                    newElements.push({
                        id: Math.random().toString(36).substr(2, 9),
                        type: 'image',
                        x: dropX - width / 2,
                        y: dropY - height / 2,
                        width,
                        height,
                        src
                    });

                    processedCount++;
                    if (processedCount === imageFiles.length) {
                        setElements(prev => {
                            const updated = [...prev, ...newElements];
                            setTimeout(addToHistory, 0);
                            return updated;
                        });
                        if (newElements.length === 1) {
                            setSelectedImageId(newElements[0].id);
                            setTool('select');
                        }
                    }
                };
                img.src = src;
            };
            reader.readAsDataURL(file);
        });
    };

    const handleResizeStart = (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        e.preventDefault();
        setResizingImageId(id);
        lastMousePos.current = getMousePos(e);
        const el = elements.find(i => i.id === id);
        if (el) {
            initialImageDims.current = { ...el };
        }
    };

    const saveCanvas = () => {
        const data = {
            paths,
            elements
        };
        const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'canvas-drawing.json';
        a.click();
        URL.revokeObjectURL(url);
    };

    const loadCanvas = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const data = JSON.parse(event.target?.result as string);
                if (data.paths && (data.elements || data.images)) {
                    setPaths(data.paths);
                    // Support legacy 'images' key for backward compatibility
                    setElements(data.elements || data.images.map((img: any) => ({ ...img, type: 'image' })));
                    setHistory([{ paths: data.paths, elements: data.elements || data.images.map((img: any) => ({ ...img, type: 'image' })) }]);
                    setHistoryStep(0);
                }
            } catch (err) {
                console.error('Failed to load canvas:', err);
                alert('Invalid file format');
            }
        };
        reader.readAsText(file);
        // Reset input so same file can be loaded again
        e.target.value = '';
    };

    const toSvgPath = (points: Point[]) => {
        if (points.length === 0) return '';
        const d = points.map((p, i) => (i === 0 ? `M ${p.x} ${p.y}` : `L ${p.x} ${p.y}`)).join(' ');
        return d;
    };

    const handleToolCall = async (name: string, args: any): Promise<string> => {
        console.log('Tool call:', name, args);

        if (name === 'create_element') {
            const { type, text, x, y, color: cmdColor, relative_position, id, relative_to_element_id } = args;
            const centerX = (containerRef.current?.clientWidth || 800) / 2;
            const centerY = (containerRef.current?.clientHeight || 600) / 2;

            let finalX = x;
            let finalY = y;

            // Default color for sticky notes if not specified
            const elementColor = cmdColor || (type === 'sticky' ? '#fef3c7' : color);

            // Smart placement logic
            if (finalX === undefined || finalY === undefined) {
                // Use the ref if available (most recent), otherwise state
                // Priority: relative_to_element_id > latestElementRef > last element in array
                let anchorElement = relative_to_element_id
                    ? elements.find(el => el.id === relative_to_element_id)
                    : (latestElementRef.current || elements[elements.length - 1]);

                const padding = 50;

                // Robust dynamic sizing
                const textLength = text ? text.length : 0;

                // For Text: Cap width, grow height
                // Assume ~10px per char width, max width 400px
                // Line height ~30px
                let newWidth = 200;
                let newHeight = 100;

                if (type === 'text') {
                    const charsPerLine = 35; // Approx
                    const lineHeight = 30;
                    const minWidth = 200;
                    const maxWidth = 500;

                    // If short, fit width
                    if (textLength < charsPerLine) {
                        newWidth = Math.max(minWidth, textLength * 12 + 40); // +40 padding
                        newHeight = 60;
                    } else {
                        // If long, wrap
                        newWidth = maxWidth;
                        const lines = Math.ceil(textLength / (maxWidth / 12)); // Approx chars per line
                        newHeight = Math.max(60, lines * lineHeight + 40);
                    }
                } else if (type === 'sticky') {
                    // For Sticky: Grow square-ish
                    const baseSize = 250;
                    // More aggressive scaling: 1500 area per char?
                    const areaNeeded = Math.max(baseSize * baseSize, textLength * 1500);
                    const side = Math.sqrt(areaNeeded);
                    const clampedSide = Math.min(600, Math.max(baseSize, side));

                    newWidth = clampedSide;
                    newHeight = clampedSide;
                } else {
                    // Default for shapes
                    newWidth = 100;
                    newHeight = 100;
                }

                if (relative_position && anchorElement) {
                    switch (relative_position) {
                        case 'left':
                            finalX = anchorElement.x - newWidth - padding;
                            finalY = anchorElement.y + (anchorElement.height - newHeight) / 2;
                            break;
                        case 'right':
                            finalX = anchorElement.x + anchorElement.width + padding;
                            finalY = anchorElement.y + (anchorElement.height - newHeight) / 2;
                            break;
                        case 'top':
                            finalX = anchorElement.x + (anchorElement.width - newWidth) / 2;
                            finalY = anchorElement.y - newHeight - padding;
                            break;
                        case 'bottom':
                            finalX = anchorElement.x + (anchorElement.width - newWidth) / 2;
                            finalY = anchorElement.y + anchorElement.height + padding;
                            break;
                        case 'center':
                        default:
                            finalX = anchorElement.x + anchorElement.width + padding; // Default flow right
                            finalY = anchorElement.y;
                            break;
                    }
                } else if (anchorElement && !relative_position) {
                    // Auto-flow right if no position specified
                    finalX = anchorElement.x + anchorElement.width + padding;
                    finalY = anchorElement.y;
                } else {
                    // Fallback to viewport center
                    finalX = (centerX - offset.x) / scale - newWidth / 2;
                    finalY = (centerY - offset.y) / scale - newHeight / 2;
                }
            }

            const newElement: CanvasElement = {
                id: id || Math.random().toString(36).substr(2, 9),
                type: type as ElementType,
                x: finalX,
                y: finalY,
                width: type === 'text' ? (text ? Math.max(200, text.length * 10) : 200) : 100,
                height: type === 'text' ? (text ? Math.max(50, Math.ceil(text.length / 30) * 30) : 50) : 100,
                color: elementColor,
                text: text || '',
                fontSize: fontSize,
                fontFamily: fontFamily
            };

            setElements(prev => [...prev, newElement]);
            latestElementRef.current = newElement;
            setTimeout(addToHistory, 0);
            return JSON.stringify({ success: true, elementId: newElement.id });
        }


        if (name === 'generate_image') {
            const { prompt, x, y, id, relative_to_element_id } = args;
            try {
                const apiKey = import.meta.env.VITE_GEMINI_API_KEY;
                if (!apiKey) return JSON.stringify({ success: false, error: 'No Gemini API Key' });

                const imageUrl = await generateImage(prompt, apiKey);

                // Post-process to remove white background
                let finalImageUrl = imageUrl;
                try {
                    finalImageUrl = await removeWhiteBackground(imageUrl);
                } catch (err) {
                    console.warn('Failed to remove background:', err);
                }

                // Calculate position based on relative_position or use provided x/y
                let targetX = x;
                let targetY = y;
                const imgSize = 400;
                const padding = 50;

                if (targetX === undefined || targetY === undefined) {
                    let anchorElement = relative_to_element_id
                        ? elements.find(el => el.id === relative_to_element_id)
                        : (latestElementRef.current || elements[elements.length - 1]);

                    if (args.relative_position && anchorElement) {
                        switch (args.relative_position) {
                            case 'left':
                                targetX = anchorElement.x - imgSize - padding;
                                targetY = anchorElement.y + (anchorElement.height - imgSize) / 2;
                                break;
                            case 'right':
                                targetX = anchorElement.x + anchorElement.width + padding;
                                targetY = anchorElement.y + (anchorElement.height - imgSize) / 2;
                                break;
                            case 'top':
                                targetX = anchorElement.x + (anchorElement.width - imgSize) / 2;
                                targetY = anchorElement.y - imgSize - padding;
                                break;
                            case 'bottom':
                                targetX = anchorElement.x + (anchorElement.width - imgSize) / 2;
                                targetY = anchorElement.y + anchorElement.height + padding;
                                break;
                            case 'center':
                            default:
                                targetX = anchorElement.x + anchorElement.width + padding;
                                targetY = anchorElement.y;
                                break;
                        }
                    } else if (anchorElement && !args.relative_position) {
                        targetX = anchorElement.x + anchorElement.width + padding;
                        targetY = anchorElement.y;
                    } else {
                        // Fallback to viewport center
                        const rect = containerRef.current?.getBoundingClientRect();
                        if (rect) {
                            const viewCenterX = (-offset.x + rect.width / 2) / scale;
                            const viewCenterY = (-offset.y + rect.height / 2) / scale;
                            targetX = viewCenterX - imgSize / 2;
                            targetY = viewCenterY - imgSize / 2;
                        } else {
                            targetX = 0;
                            targetY = 0;
                        }
                    }
                }

                const newElement: CanvasElement = {
                    id: id || Math.random().toString(36).substr(2, 9),
                    type: 'image',
                    x: targetX,
                    y: targetY,
                    width: imgSize,
                    height: imgSize,
                    src: finalImageUrl
                };

                setElements(prev => [...prev, newElement]);
                latestElementRef.current = newElement;
                setTimeout(addToHistory, 0);
                return JSON.stringify({ success: true, elementId: newElement.id });
            } catch (e: any) {
                return JSON.stringify({ success: false, error: e.message });
            }
        }

        if (name === 'create_arrow') {
            const { fromId, toId } = args;
            const fromEl = elements.find(el => el.id === fromId);
            const toEl = elements.find(el => el.id === toId);

            if (fromEl && toEl) {
                // Calculate centers
                const cx1 = fromEl.x + fromEl.width / 2;
                const cy1 = fromEl.y + fromEl.height / 2;
                const cx2 = toEl.x + toEl.width / 2;
                const cy2 = toEl.y + toEl.height / 2;

                // Calculate intersection with edges
                const getIntersection = (cx: number, cy: number, w: number, h: number, targetX: number, targetY: number) => {
                    const dx = targetX - cx;
                    const dy = targetY - cy;
                    if (dx === 0 && dy === 0) return { x: cx, y: cy };

                    const scaleX = (w / 2) / Math.abs(dx);
                    const scaleY = (h / 2) / Math.abs(dy);
                    const scale = Math.min(scaleX, scaleY);

                    return {
                        x: cx + dx * scale,
                        y: cy + dy * scale
                    };
                };

                // Calculate intersection with "halfway" box (50% of dimensions)
                // This places the arrow start/end points halfway between center and edge
                const start = getIntersection(cx1, cy1, fromEl.width * 0.5, fromEl.height * 0.5, cx2, cy2);
                const end = getIntersection(cx2, cy2, toEl.width * 0.5, toEl.height * 0.5, cx1, cy1);

                const minX = Math.min(start.x, end.x);
                const minY = Math.min(start.y, end.y);
                const width = Math.abs(end.x - start.x);
                const height = Math.abs(end.y - start.y);

                const newElement: CanvasElement = {
                    id: Math.random().toString(36).substr(2, 9),
                    type: 'arrow',
                    x: minX,
                    y: minY,
                    width: Math.max(20, width),
                    height: Math.max(20, height),
                    points: [
                        { x: start.x - minX, y: start.y - minY },
                        { x: end.x - minX, y: end.y - minY }
                    ],
                    color: '#000000'
                };

                setElements(prev => [...prev, newElement]);
                setTimeout(addToHistory, 0);
                return JSON.stringify({ success: true });
            }
            return JSON.stringify({ success: false, error: 'Elements not found' });
        }

        if (name === 'delete_element') {
            const { elementId } = args;
            setElements(prev => {
                const exists = prev.some(el => el.id === elementId);
                if (!exists) return prev;
                return prev.filter(el => el.id !== elementId);
            });
            setTimeout(addToHistory, 0);
            return JSON.stringify({ success: true, message: 'Element deleted' });
        }

        return JSON.stringify({ success: false, error: 'Unknown tool' });
    };

    return (
        <div className="w-full h-screen overflow-hidden bg-[#f0f2f5] relative select-none">
            {/* Toolbar */}
            <div className="absolute top-4 left-1/2 -translate-x-1/2 bg-white p-1.5 rounded-xl shadow-xl flex gap-1 z-10 border border-gray-200 items-center">
                <div className="flex gap-1 pr-2 border-r border-gray-200">
                    <button
                        className={cn("p-2 rounded-lg hover:bg-gray-100 transition-colors", tool === 'select' && "bg-blue-50 text-blue-600")}
                        onClick={() => setTool('select')}
                        title="Select (V)"
                    >
                        <MousePointer2 size={20} />
                    </button>
                    <button
                        className={cn("p-2 rounded-lg hover:bg-gray-100 transition-colors", tool === 'pen' && "bg-blue-50 text-blue-600")}
                        onClick={() => setTool('pen')}
                        title="Pen (P)"
                    >
                        <Pencil size={20} />
                    </button>

                    {/* Shape Tools */}
                    <button
                        className={cn("p-2 rounded-lg hover:bg-gray-100 transition-colors", tool === 'rectangle' && "bg-blue-50 text-blue-600")}
                        onClick={() => setTool('rectangle')}
                        title="Rectangle"
                    >
                        <div className="w-5 h-5 border-2 border-current rounded-sm" />
                    </button>
                    <button
                        className={cn("p-2 rounded-lg hover:bg-gray-100 transition-colors", tool === 'circle' && "bg-blue-50 text-blue-600")}
                        onClick={() => setTool('circle')}
                        title="Circle"
                    >
                        <div className="w-5 h-5 border-2 border-current rounded-full" />
                    </button>
                    <button
                        className={cn("p-2 rounded-lg hover:bg-gray-100 transition-colors", tool === 'sticky' && "bg-blue-50 text-blue-600")}
                        onClick={() => setTool('sticky')}
                        title="Sticky Note"
                    >
                        <div className="w-5 h-5 bg-yellow-200 border border-yellow-400 shadow-sm" />
                    </button>
                    <button
                        className={cn("p-2 rounded-lg hover:bg-gray-100 transition-colors", tool === 'text' && "bg-blue-50 text-blue-600")}
                        onClick={() => setTool('text')}
                        title="Text (T)"
                    >
                        <Type size={20} />
                    </button>

                    <button
                        className="p-2 rounded-lg hover:bg-gray-100 transition-colors"
                        onClick={() => fileInputRef.current?.click()}
                        title="Add Image"
                    >
                        <ImageIcon size={20} />
                    </button>
                </div>

                {/* Pen Options */}
                {tool === 'pen' && (
                    <div className="flex gap-2 px-2 items-center border-r border-gray-200">
                        <div className="flex gap-1">
                            {COLORS.map(c => (
                                <button
                                    key={c}
                                    className={cn(
                                        "w-6 h-6 rounded-full border border-gray-200 transition-transform hover:scale-110",
                                        color === c && "ring-2 ring-blue-500 ring-offset-1"
                                    )}
                                    style={{ backgroundColor: c }}
                                    onClick={() => setColor(c)}
                                />
                            ))}
                        </div>
                        <div className="w-px h-6 bg-gray-200 mx-1" />
                        <div className="flex gap-2 items-center">
                            <span className="text-xs text-gray-500 font-medium w-8 text-right">{strokeWidth}px</span>
                            <input
                                type="range"
                                min="1"
                                max="50"
                                value={strokeWidth}
                                onChange={(e) => setStrokeWidth(parseInt(e.target.value))}
                                className="w-24 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
                            />
                        </div>
                    </div>
                )}

                {/* Text Options */}
                {(tool === 'text' || (selectedImageId && elements.find(el => el.id === selectedImageId)?.type === 'text')) && (
                    <div className="flex gap-2 px-2 items-center border-r border-gray-200">
                        <div className="flex gap-1">
                            {COLORS.map(c => (
                                <button
                                    key={c}
                                    className={cn(
                                        "w-6 h-6 rounded-full border border-gray-200 transition-transform hover:scale-110",
                                        color === c && "ring-2 ring-blue-500 ring-offset-1"
                                    )}
                                    style={{ backgroundColor: c }}
                                    onClick={() => {
                                        setColor(c);
                                        if (selectedImageId) {
                                            setElements(prev => prev.map(el => el.id === selectedImageId ? { ...el, color: c } : el));
                                        }
                                    }}
                                />
                            ))}
                        </div>
                        <div className="w-px h-6 bg-gray-200 mx-1" />
                        <select
                            className="text-sm border border-gray-200 rounded px-1 py-0.5 outline-none focus:border-blue-500"
                            value={fontFamily}
                            onChange={(e) => {
                                setFontFamily(e.target.value);
                                if (selectedImageId) {
                                    setElements(prev => prev.map(el => el.id === selectedImageId ? { ...el, fontFamily: e.target.value } : el));
                                }
                            }}
                        >
                            {FONTS.map(f => (
                                <option key={f.id} value={f.id}>{f.name}</option>
                            ))}
                        </select>
                        <div className="flex gap-2 items-center">
                            <span className="text-xs text-gray-500 font-medium w-8 text-right">{fontSize}px</span>
                            <input
                                type="range"
                                min="12"
                                max="72"
                                value={fontSize}
                                onChange={(e) => {
                                    const size = parseInt(e.target.value);
                                    setFontSize(size);
                                    if (selectedImageId) {
                                        setElements(prev => prev.map(el => el.id === selectedImageId ? { ...el, fontSize: size } : el));
                                    }
                                }}
                                className="w-24 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
                            />
                        </div>
                    </div>
                )}

                {/* Layer Management */}
                {selectedImageId && tool === 'select' && (
                    <div className="flex gap-1 px-2 items-center border-r border-gray-200">
                        <button
                            className="p-2 rounded-lg hover:bg-gray-100 transition-colors"
                            onClick={bringForward}
                            title="Bring Forward"
                        >
                            <ArrowUp size={20} />
                        </button>
                        <button
                            className="p-2 rounded-lg hover:bg-gray-100 transition-colors"
                            onClick={sendBackward}
                            title="Send Backward"
                        >
                            <ArrowDown size={20} />
                        </button>
                    </div>
                )}

                <div className="flex gap-1 pl-2">
                    <button className="p-2 rounded-lg hover:bg-gray-100 transition-colors" onClick={undo} disabled={historyStep <= 0} title="Undo">
                        <Undo2 size={20} className={historyStep <= 0 ? "text-gray-300" : ""} />
                    </button>
                    <button className="p-2 rounded-lg hover:bg-gray-100 transition-colors" onClick={redo} disabled={historyStep >= history.length - 1} title="Redo">
                        <Redo2 size={20} className={historyStep >= history.length - 1 ? "text-gray-300" : ""} />
                    </button>
                </div>

                <div className="flex gap-1 pl-2 border-l border-gray-200">
                    <button className="p-2 rounded-lg hover:bg-gray-100 transition-colors" onClick={saveCanvas} title="Save">
                        <Download size={20} />
                    </button>
                    <button className="p-2 rounded-lg hover:bg-gray-100 transition-colors" onClick={() => loadInputRef.current?.click()} title="Load">
                        <Upload size={20} />
                    </button>
                </div>

                <input
                    type="file"
                    ref={fileInputRef}
                    className="hidden"
                    accept="image/*"
                    multiple
                    onChange={handleFileInput}
                />
                <input
                    type="file"
                    ref={loadInputRef}
                    className="hidden"
                    accept=".json"
                    onChange={loadCanvas}
                />
            </div>

            {/* Zoom Controls */}
            <div className="absolute bottom-4 right-4 bg-white p-1.5 rounded-xl shadow-xl flex gap-1 z-10 border border-gray-200">
                <button className="p-2 rounded-lg hover:bg-gray-100 transition-colors" onClick={() => setScale(s => Math.max(0.1, s - 0.1))}>
                    <Minus size={20} />
                </button>
                <span className="flex items-center justify-center w-12 text-sm font-medium text-gray-600">
                    {Math.round(scale * 100)}%
                </span>
                <button className="p-2 rounded-lg hover:bg-gray-100 transition-colors" onClick={() => setScale(s => Math.min(5, s + 0.1))}>
                    <Plus size={20} />
                </button>
            </div>

            {/* Canvas Area */}
            <div
                ref={containerRef}
                className="w-full h-full cursor-crosshair"
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDrop}
            >
                <div
                    style={{
                        transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
                        transformOrigin: '0 0',
                        width: '100%',
                        height: '100%',
                    }}
                >
                    {/* Grid Background */}
                    <div
                        style={{
                            position: 'absolute',
                            left: -GRID_LIMIT,
                            top: -GRID_LIMIT,
                            width: GRID_LIMIT * 2,
                            height: GRID_LIMIT * 2,
                            backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)',
                            backgroundSize: '20px 20px',
                            border: '2px dashed #cbd5e1',
                            backgroundColor: 'white'
                        }}
                    />
                    {/* Elements Layer */}
                    {elements.map(el => (
                        <div
                            key={el.id}
                            className={cn(
                                "absolute select-none group",
                                tool === 'select' && "cursor-move",
                                selectedImageId === el.id && "ring-2 ring-blue-500",
                                el.type === 'sticky' && "shadow-md flex items-center justify-center p-4"
                            )}
                            style={{
                                left: el.x,
                                top: el.y,
                                width: el.width,
                                height: el.height,
                                backgroundColor: el.type === 'sticky' ? el.color : undefined,
                                borderRadius: el.type === 'circle' ? '50%' : el.type === 'sticky' ? '2px' : '0px',
                                border: ['rectangle', 'circle'].includes(el.type) ? `2px solid ${el.color}` : undefined,
                            }}
                            onMouseDown={(e) => {
                                if (tool === 'select') {
                                    e.stopPropagation();
                                    setSelectedImageId(el.id);
                                    setDraggingImageId(el.id);
                                    lastMousePos.current = getMousePos(e);
                                }
                            }}
                        >
                            {el.type === 'image' && el.src && (
                                <img src={el.src} alt="" className="w-full h-full pointer-events-none select-none" />
                            )}

                            {(el.type === 'text' || el.type === 'sticky') && (
                                <textarea
                                    className={cn(
                                        "w-full h-full bg-transparent resize-none outline-none p-2",
                                        tool === 'select' ? "cursor-move pointer-events-none" : "cursor-text"
                                    )}
                                    style={{
                                        fontSize: el.fontSize,
                                        fontFamily: FONTS.find(f => f.id === el.fontFamily)?.value || 'sans-serif',
                                        color: el.color,
                                    }}
                                    value={el.text}
                                    readOnly={tool === 'select'}
                                    onChange={(e) => {
                                        setElements(prev => prev.map(item => item.id === el.id ? { ...item, text: e.target.value } : item));
                                    }}
                                    onBlur={() => setTimeout(addToHistory, 0)}
                                    placeholder="Type something..."
                                    onMouseDown={(e) => {
                                        if (tool === 'text') {
                                            e.stopPropagation();
                                            setSelectedImageId(el.id);
                                        }
                                    }}
                                />
                            )}

                            {/* Resize Handle (Bottom Right) */}
                            {selectedImageId === el.id && tool === 'select' && el.type !== 'text' && (
                                <div
                                    className="absolute -bottom-1.5 -right-1.5 w-4 h-4 bg-white border-2 border-blue-500 rounded-full cursor-nwse-resize z-20 shadow-sm"
                                    onMouseDown={(e) => handleResizeStart(e, el.id)}
                                />
                            )}
                            {/* Resize Handle for Text (Right only for width, or both?) - Let's keep it simple and allow both for now, or maybe auto-height? 
                                For now, standard resize handle for text box container.
                             */}
                            {selectedImageId === el.id && tool === 'select' && el.type === 'text' && (
                                <div
                                    className="absolute -bottom-1.5 -right-1.5 w-4 h-4 bg-white border-2 border-blue-500 rounded-full cursor-nwse-resize z-20 shadow-sm"
                                    onMouseDown={(e) => handleResizeStart(e, el.id)}
                                />
                            )}

                            {el.type === 'arrow' && el.points && (
                                <>
                                    <svg className="w-full h-full overflow-visible pointer-events-none">
                                        <defs>
                                            <marker
                                                id={`arrowhead-${el.id}`}
                                                markerWidth="10"
                                                markerHeight="7"
                                                refX="9"
                                                refY="3.5"
                                                orient="auto"
                                            >
                                                <polygon points="0 0, 10 3.5, 0 7" fill={el.color || '#000000'} />
                                            </marker>
                                        </defs>
                                        <line
                                            x1={el.points[0].x}
                                            y1={el.points[0].y}
                                            x2={el.points[1].x}
                                            y2={el.points[1].y}
                                            stroke={el.color || '#000000'}
                                            strokeWidth={2}
                                            markerEnd={`url(#arrowhead-${el.id})`}
                                        />
                                    </svg>
                                    {/* Arrow Handles for Shaping */}
                                    {selectedImageId === el.id && tool === 'select' && (
                                        <>
                                            <div
                                                className="absolute w-3 h-3 bg-white border-2 border-blue-500 rounded-full cursor-move z-20"
                                                style={{ left: el.points[0].x - 6, top: el.points[0].y - 6 }}
                                                onMouseDown={(e) => {
                                                    e.stopPropagation();
                                                    // Handle start point drag - implemented in handleMouseMove via resizingImageId logic or new state
                                                    // For simplicity, let's reuse resizingImageId but with a special flag or ID
                                                    setResizingImageId(`${el.id}-start`);
                                                    lastMousePos.current = getMousePos(e);
                                                }}
                                            />
                                            <div
                                                className="absolute w-3 h-3 bg-white border-2 border-blue-500 rounded-full cursor-move z-20"
                                                style={{ left: el.points[1].x - 6, top: el.points[1].y - 6 }}
                                                onMouseDown={(e) => {
                                                    e.stopPropagation();
                                                    setResizingImageId(`${el.id}-end`);
                                                    lastMousePos.current = getMousePos(e);
                                                }}
                                            />
                                        </>
                                    )}
                                </>
                            )}
                        </div>
                    ))}

                    {/* Current Element Preview (for shapes/stickies being drawn) */}
                    {currentElement && (
                        <div
                            className={cn(
                                "absolute select-none opacity-60",
                                currentElement.type === 'sticky' && "shadow-md flex items-center justify-center p-4"
                            )}
                            style={{
                                left: currentElement.width < 0 ? currentElement.x + currentElement.width : currentElement.x,
                                top: currentElement.height < 0 ? currentElement.y + currentElement.height : currentElement.y,
                                width: Math.abs(currentElement.width),
                                height: Math.abs(currentElement.height),
                                backgroundColor: currentElement.type === 'sticky' ? currentElement.color : undefined,
                                borderRadius: currentElement.type === 'circle' ? '50%' : currentElement.type === 'sticky' ? '2px' : '0px',
                                border: ['rectangle', 'circle'].includes(currentElement.type) ? `2px dashed ${currentElement.color}` : undefined,
                            }}
                        />
                    )}

                    {/* Drawing Layer */}
                    <svg className="w-full h-full overflow-visible pointer-events-none absolute top-0 left-0">
                        <defs>
                            <marker
                                id="arrowhead"
                                markerWidth="10"
                                markerHeight="7"
                                refX="9"
                                refY="3.5"
                                orient="auto"
                            >
                                <polygon points="0 0, 10 3.5, 0 7" fill="#000000" />
                            </marker>
                        </defs>
                        {paths.map((path, i) => (
                            <path
                                key={i}
                                d={toSvgPath(path.points)}
                                stroke={path.color}
                                strokeWidth={path.strokeWidth}
                                fill="none"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                markerEnd={path.isArrow ? "url(#arrowhead)" : undefined}
                            />
                        ))}
                        {currentPath.length > 0 && (
                            <path
                                d={toSvgPath(currentPath)}
                                stroke={color}
                                strokeWidth={strokeWidth}
                                fill="none"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            />
                        )}
                    </svg>
                </div>
            </div>
            <VoiceControl onToolCall={handleToolCall} />
        </div>
    );
};
