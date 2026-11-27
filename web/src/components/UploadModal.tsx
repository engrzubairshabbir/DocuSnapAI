import React, { useState, useRef, useEffect } from 'react';
import { X, Upload, Camera, Sparkles, FileText, AlertCircle, RotateCcw } from 'lucide-react';
import { analyzeDocumentWithGemini } from '../gemini.ts';
import { uploadImageAndThumbnail, saveDocument } from '../firebase.ts';
import { DocumentEntity } from '../types.ts';

interface Props {
  userId: string;
  isOpen: boolean;
  onClose: () => void;
  onDocumentAdded: (doc: DocumentEntity) => void;
}

export const UploadModal: React.FC<Props> = ({ userId, isOpen, onClose, onDocumentAdded }) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isPdf, setIsPdf] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [ocrError, setOcrError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!isOpen) return null;

  const clearSelection = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    setOcrError(null);
    setStatusMessage('');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(file);
      setOcrError(null);
      const isFilePdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      setIsPdf(isFilePdf);
      if (isFilePdf) {
        setPreviewUrl(null);
      } else {
        setPreviewUrl(URL.createObjectURL(file));
      }
    }
  };

  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        const base64 = result.includes(',') ? result.split(',')[1] : result;
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  const createDocumentThumbnail = (title: string, isPdfDoc: boolean): Promise<{ blob: Blob; dataUrl: string }> => {
    return new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      canvas.width = 400;
      canvas.height = 300;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0B1120';
        ctx.fillRect(0, 0, 400, 300);

        // Header gradient
        const grad = ctx.createLinearGradient(0, 0, 400, 0);
        grad.addColorStop(0, '#7928CA');
        grad.addColorStop(1, '#00DFD8');
        ctx.fillStyle = grad;
        ctx.fillRect(20, 20, 360, 6);

        // Badge
        ctx.fillStyle = isPdfDoc ? '#DC2626' : '#2563EB';
        ctx.beginPath();
        ctx.roundRect(30, 40, 70, 28, 6);
        ctx.fill();

        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 14px sans-serif';
        ctx.fillText(isPdfDoc ? 'PDF DOC' : 'DOCUMENT', 38, 59);

        // Title text
        ctx.fillStyle = '#F3F4F6';
        ctx.font = 'bold 16px sans-serif';
        const displayTitle = title.length > 32 ? title.slice(0, 32) + '...' : title;
        ctx.fillText(displayTitle, 30, 110);

        // Subtext
        ctx.fillStyle = '#9CA3AF';
        ctx.font = '12px sans-serif';
        ctx.fillText('DocuSnap AI Smart Vault', 30, 140);
      }
      const dataUrl = canvas.toDataURL('image/webp', 0.8);
      canvas.toBlob((blob) => {
        resolve({ blob: blob || new Blob(), dataUrl });
      }, 'image/webp', 0.8);
    });
  };

  /**
   * iOS-safe offscreen HTML5 Canvas pipeline:
   * - Respects EXIF orientation via createImageBitmap({ imageOrientation: 'from-image' }) with Image fallback
   * - Downscales high-res iPhone images to maxDim (1600px for OCR, 200px for thumbnails)
   * - Compresses to JPEG (0.85 quality for OCR) and explicitly releases Canvas/Blob memory
   */
  const downscaleImage = async (
    imageFile: File,
    maxDim: number,
    quality: number
  ): Promise<{ blob: Blob; dataUrl: string }> => {
    const canvas = document.createElement('canvas');
    let objectUrl: string | null = null;
    let bitmap: ImageBitmap | null = null;

    try {
      let srcWidth = 0;
      let srcHeight = 0;
      let drawSource: CanvasImageSource | null = null;

      if (typeof createImageBitmap === 'function') {
        try {
          bitmap = await createImageBitmap(imageFile, { imageOrientation: 'from-image' });
          srcWidth = bitmap.width;
          srcHeight = bitmap.height;
          drawSource = bitmap;
        } catch {
          bitmap = null;
        }
      }

      if (!drawSource) {
        objectUrl = URL.createObjectURL(imageFile);
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Could not decode image format on this browser.'));
          img.src = objectUrl!;
        });
        if (typeof img.decode === 'function') {
          await img.decode().catch(() => {});
        }
        srcWidth = img.naturalWidth || img.width;
        srcHeight = img.naturalHeight || img.height;
        drawSource = img;
      }

      let width = srcWidth;
      let height = srcHeight;
      if (width > height) {
        if (width > maxDim) {
          height = Math.max(1, Math.round((height * maxDim) / width));
          width = maxDim;
        }
      } else if (height > maxDim) {
        width = Math.max(1, Math.round((width * maxDim) / height));
        height = maxDim;
      }

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');

      // White background prevents transparent PNG/HEIC alpha turning black in JPEG
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(drawSource, 0, 0, width, height);

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Canvas blob conversion failed'))),
          'image/jpeg',
          quality
        );
      });

      return { blob, dataUrl };
    } finally {
      if (bitmap && typeof bitmap.close === 'function') {
        bitmap.close();
      }
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      canvas.width = 0;
      canvas.height = 0;
    }
  };

  const handleUploadAndAnalyze = async () => {
    if (!selectedFile) return;

    try {
      setProcessing(true);
      setOcrError(null);
      const isFilePdf = selectedFile.type === 'application/pdf' || selectedFile.name.toLowerCase().endsWith('.pdf');
      const docId = `web-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

      let fullBlob: Blob;
      let thumbBlob: Blob;
      let thumbDataUrl = '';
      let base64Data: string;
      const mimeType = isFilePdf ? 'application/pdf' : 'image/jpeg';

      if (isFilePdf) {
        setStatusMessage('Reading PDF Document...');
        base64Data = await fileToBase64(selectedFile);
        fullBlob = selectedFile;
        const thumb = await createDocumentThumbnail(selectedFile.name, true);
        thumbBlob = thumb.blob;
        thumbDataUrl = thumb.dataUrl;
      } else {
        setStatusMessage('Optimizing image for iOS/Web OCR...');
        const full = await downscaleImage(selectedFile, 1600, 0.85);
        const thumb = await downscaleImage(selectedFile, 200, 0.72);
        base64Data = full.dataUrl.split(',')[1];
        fullBlob = full.blob;
        thumbBlob = thumb.blob;
        thumbDataUrl = thumb.dataUrl;
      }

      setStatusMessage('Extracting text with Gemini Vision AI...');
      const analysis = await analyzeDocumentWithGemini(base64Data, mimeType);

      if (!analysis.raw_ocr?.trim() && !analysis.summary?.trim()) {
        throw new Error('No readable text was detected in this document. Please try again with a clearer photo.');
      }

      setStatusMessage('Syncing to Cloud Vault...');
      const { fullUrl, thumbUrl } = await uploadImageAndThumbnail(userId, docId, fullBlob, thumbBlob);

      setStatusMessage('Indexing in Smart Vault...');
      const newDoc: DocumentEntity = {
        id: docId,
        file_hash: `hash-${docId}`,
        cloud_storage_url: fullUrl,
        thumbnail_url: thumbUrl || thumbDataUrl,
        raw_ocr_text: analysis.raw_ocr,
        title: analysis.title || selectedFile.name,
        ai_summary: analysis.summary,
        document_type: isFilePdf && analysis.document_type === 'General Document' ? 'Utility Bill' : analysis.document_type,
        key_entities_json: JSON.stringify(analysis.key_entities),
        searchable_tags_json: JSON.stringify([
          ...(analysis.searchable_tags || []),
          ...(isFilePdf ? ['pdf', 'document'] : [])
        ]),
        date_detected: analysis.key_entities?.date || new Date().toISOString().split('T')[0],
        sync_status: 'SYNCED',
        timestamp: Date.now()
      };

      await saveDocument(userId, newDoc);
      onDocumentAdded(newDoc);
      clearSelection();
      onClose();
    } catch (e: any) {
      console.error('Document OCR error:', e);
      setOcrError(e?.message || 'OCR failed to extract text from this document. Please tap Retry OCR.');
      setStatusMessage('');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="bg-[#111827] border border-cyan-500/40 rounded-3xl w-full max-w-lg overflow-hidden shadow-[0_0_50px_rgba(0,245,255,0.15)] animate-in zoom-in-95 duration-200">
        <div className="p-5 border-b border-gray-800 flex items-center justify-between bg-[#161F33]">
          <h2 className="text-base font-semibold text-white flex items-center space-x-2">
            <Sparkles className="w-4 h-4 text-cyan-400" />
            <span>Add Bill, Prescription or Document</span>
          </h2>
          <button
            onClick={onClose}
            disabled={processing}
            className="text-gray-400 hover:text-white p-1 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* File Selector / Camera Trigger */}
          {!selectedFile ? (
            <div className="space-y-3">
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-gray-700 hover:border-cyan-400 rounded-2xl p-8 text-center cursor-pointer transition-colors bg-[#0B0F19]/50 group"
              >
                <Upload className="w-10 h-10 mx-auto text-gray-500 group-hover:text-cyan-400 transition-colors mb-2" />
                <p className="text-sm font-medium text-gray-200">
                  Upload PDF, Prescription or Bill
                </p>
                <p className="text-xs text-cyan-400/80 mt-1">Supports PDF, PNG, JPG, WEBP &amp; all document formats</p>
              </div>

              <div className="text-center text-xs text-gray-600 font-semibold uppercase">Or</div>

              <button
                onClick={() => cameraInputRef.current?.click()}
                className="w-full py-3 bg-[#1F2937] hover:bg-[#253245] border border-gray-700 text-gray-200 rounded-xl text-sm font-medium flex items-center justify-center space-x-2 transition-colors"
              >
                <Camera className="w-4 h-4 text-cyan-400" />
                <span>Snap Camera Photo Now</span>
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,application/pdf,.pdf,.doc,.docx"
                onChange={handleFileChange}
                className="hidden"
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>
          ) : (
            <div className="space-y-4">
              {isPdf ? (
                <div className="relative p-6 bg-[#0E1526] rounded-2xl border border-red-500/40 flex items-center space-x-4 shadow-[0_0_20px_rgba(239,68,68,0.2)]">
                  <div className="w-14 h-14 rounded-xl bg-red-950/60 border border-red-500/50 flex items-center justify-center text-red-400 flex-shrink-0">
                    <FileText className="w-7 h-7" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[10px] uppercase font-bold text-red-400 tracking-wider">PDF Document</div>
                    <div className="text-sm font-semibold text-white truncate">{selectedFile.name}</div>
                    <div className="text-xs text-gray-400 mt-0.5">{(selectedFile.size / 1024).toFixed(1)} KB</div>
                  </div>
                  {!processing && (
                    <button
                      onClick={clearSelection}
                      className="p-1.5 rounded-full bg-black/60 text-gray-300 hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ) : (
                <div className="relative h-60 bg-gray-950 rounded-2xl overflow-hidden border border-gray-800 flex items-center justify-center">
                  <img
                    src={previewUrl || ''}
                    alt="Selected Preview"
                    className="w-full h-full object-contain"
                  />
                  {!processing && (
                    <button
                      onClick={clearSelection}
                      className="absolute top-2 right-2 p-1.5 rounded-full bg-black/70 text-gray-300 hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}

              {processing && (
                <div className="bg-[#10192E] p-3.5 rounded-xl border border-cyan-500/40 flex items-center space-x-3 text-xs text-cyan-300">
                  <div className="animate-spin">
                    <Sparkles className="w-4 h-4 text-cyan-400" />
                  </div>
                  <span>{statusMessage}</span>
                </div>
              )}

              {ocrError && !processing && (
                <div className="bg-red-950/40 border border-red-500/40 rounded-xl p-3.5 flex items-start justify-between gap-3 text-xs text-red-200">
                  <div className="flex items-start space-x-2">
                    <AlertCircle className="w-4 h-4 text-red-400 flex-shrink-0 mt-0.5" />
                    <span>{ocrError}</span>
                  </div>
                  <button
                    onClick={handleUploadAndAnalyze}
                    className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg font-semibold flex items-center space-x-1 whitespace-nowrap flex-shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Retry OCR</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-gray-800 bg-[#161F33] flex items-center justify-end space-x-3">
          <button
            onClick={onClose}
            disabled={processing}
            className="px-4 py-2 text-xs font-medium text-gray-400 hover:text-white rounded-xl"
          >
            Cancel
          </button>
          <button
            onClick={handleUploadAndAnalyze}
            disabled={!selectedFile || processing}
            className="px-5 py-2 bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 disabled:opacity-50 text-white text-xs font-semibold rounded-xl flex items-center space-x-2 shadow-lg shadow-cyan-500/20 transition-all"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{processing ? 'Processing...' : 'Analyze & Save'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
