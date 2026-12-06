"use client";

import React, { useState, useRef, useEffect } from "react";
import { UploadCloud, CheckCircle2, AlertCircle, Loader2, X, RefreshCw, FileText, Video, Image as ImageIcon } from "lucide-react";

const MULTIPART_THRESHOLD_BYTES = 10 * 1024 * 1024; // 10 MB
const MULTIPART_CHUNK_SIZE = 10 * 1024 * 1024; // 10 MB per part
const MAX_PART_RETRIES = 3;

interface R2DirectUploaderProps {
  label: string;
  accept: string;
  fileCategory: "video" | "pdf" | "thumbnail" | "assignment" | "other";
  courseId?: string;
  moduleId?: string;
  lectureId?: string;
  currentKey?: string | null;
  onUploadSuccess: (key: string) => void;
  onVideoMetaExtracted?: (meta: {
    duration: string;
    durationSeconds: number;
    thumbnailBlob?: Blob;
    thumbnailDataUrl?: string;
  }) => void;
  maxSizeMB?: number;
}

export function R2DirectUploader({
  label,
  accept,
  fileCategory,
  courseId,
  moduleId,
  lectureId,
  currentKey,
  onUploadSuccess,
  onVideoMetaExtracted,
  maxSizeMB = 500, // up to 500MB
}: R2DirectUploaderProps) {
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number>(0);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadedKey, setUploadedKey] = useState<string | null>(currentKey || null);
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const cancelledRef = useRef<boolean>(false);
  const multipartSessionRef = useRef<{ key: string; uploadId: string } | null>(null);

  useEffect(() => {
    setUploadedKey(currentKey || null);
  }, [currentKey]);

  const extractVideoMeta = (videoFile: File) => {
    try {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;
      const objectUrl = URL.createObjectURL(videoFile);
      video.src = objectUrl;

      video.onloadedmetadata = () => {
        const totalSec = Math.round(video.duration || 0);
        const mins = Math.floor(totalSec / 60);
        const secs = totalSec % 60;
        const hrs = Math.floor(mins / 60);
        const remMins = mins % 60;
        const formatted =
          hrs > 0
            ? `${hrs}:${remMins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`
            : `${mins}:${secs.toString().padStart(2, "0")}`;

        // Attempt to seek to 1.5 seconds to capture a representative thumbnail
        const seekTime = Math.min(2, Math.max(0.5, (video.duration || 10) * 0.1));
        video.currentTime = seekTime;

        video.onseeked = () => {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = video.videoWidth || 640;
            canvas.height = video.videoHeight || 360;
            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
              canvas.toBlob(
                (blob) => {
                  URL.revokeObjectURL(objectUrl);
                  if (onVideoMetaExtracted) {
                    onVideoMetaExtracted({
                      duration: formatted,
                      durationSeconds: totalSec,
                      thumbnailBlob: blob || undefined,
                      thumbnailDataUrl: dataUrl,
                    });
                  }
                },
                "image/jpeg",
                0.85
              );
              return;
            }
          } catch (canvasErr) {
            console.warn("Could not capture thumbnail canvas:", canvasErr);
          }
          URL.revokeObjectURL(objectUrl);
          if (onVideoMetaExtracted) {
            onVideoMetaExtracted({
              duration: formatted,
              durationSeconds: totalSec,
            });
          }
        };
      };

      video.onerror = () => {
        URL.revokeObjectURL(objectUrl);
      };
    } catch (e) {
      console.warn("Failed to extract video metadata:", e);
    }
  };

  const handleFileSelect = (selectedFile: File) => {
    setError(null);
    if (selectedFile.size > maxSizeMB * 1024 * 1024) {
      setError(`File exceeds maximum allowed size of ${maxSizeMB}MB.`);
      return;
    }
    setFile(selectedFile);

    if ((fileCategory === "video" || selectedFile.type.startsWith("video/")) && onVideoMetaExtracted) {
      extractVideoMeta(selectedFile);
    }

    startDirectUpload(selectedFile);
  };

  const uploadChunkWithXhr = (
    url: string,
    chunk: Blob,
    contentType: string,
    onChunkProgress: (loadedBytes: number) => void
  ): Promise<{ etag: string | null }> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhrRef.current = xhr;
      xhr.timeout = 0;

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          onChunkProgress(event.loaded);
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          const etag = xhr.getResponseHeader("ETag") || xhr.getResponseHeader("etag");
          resolve({ etag });
        } else {
          reject(new Error(`Upload failed with status ${xhr.status}`));
        }
      };

      xhr.onerror = () => reject(new Error("CORS_OR_NETWORK_ERROR"));
      xhr.onabort = () => reject(new Error("UPLOAD_CANCELLED"));

      xhr.open("PUT", url, true);
      if (contentType) {
        xhr.setRequestHeader("Content-Type", contentType);
      }
      xhr.send(chunk);
    });
  };

  const startMultipartUpload = async (fileToUpload: File): Promise<{ handled: boolean; fallbackSinglePut?: boolean }> => {
    const initRes = await fetch("/api/uploads/multipart/initiate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: fileToUpload.name,
        contentType: fileToUpload.type || "application/octet-stream",
        courseId,
        moduleId,
        lectureId,
      }),
    });

    if (!initRes.ok) {
      const errData = await initRes.json().catch(() => ({}));
      throw new Error(errData.error || "Failed to initialize multipart upload");
    }

    const { uploadId, key } = await initRes.json();
    multipartSessionRef.current = { key, uploadId };

    const totalParts = Math.ceil(fileToUpload.size / MULTIPART_CHUNK_SIZE);
    const completedParts: { PartNumber: number; ETag: string }[] = [];
    let uploadedBytes = 0;

    try {
      for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
        if (cancelledRef.current) {
          throw new Error("UPLOAD_CANCELLED");
        }

        const start = (partNumber - 1) * MULTIPART_CHUNK_SIZE;
        const end = Math.min(start + MULTIPART_CHUNK_SIZE, fileToUpload.size);
        const chunk = fileToUpload.slice(start, end);

        let partSuccess = false;
        let lastErr: any = null;

        for (let attempt = 1; attempt <= MAX_PART_RETRIES; attempt++) {
          if (cancelledRef.current) {
            throw new Error("UPLOAD_CANCELLED");
          }
          try {
            const partUrlRes = await fetch("/api/uploads/multipart/part-url", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ key, uploadId, partNumber }),
            });
            if (!partUrlRes.ok) {
              const errData = await partUrlRes.json().catch(() => ({}));
              throw new Error(errData.error || "Failed to get part upload URL");
            }
            const { uploadUrl } = await partUrlRes.json();

            const { etag } = await uploadChunkWithXhr(
              uploadUrl,
              chunk,
              fileToUpload.type || "application/octet-stream",
              (loadedInChunk) => {
                const totalLoaded = uploadedBytes + loadedInChunk;
                const pct = Math.min(99, Math.round((totalLoaded / fileToUpload.size) * 100));
                setProgress(pct);
              }
            );

            if (!etag) {
              // R2 CORS ExposeHeaders doesn't expose ETag; abort multipart and fall back to single PUT
              if (partNumber === 1) {
                await fetch("/api/uploads/multipart/complete", {
                  method: "DELETE",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ key, uploadId }),
                }).catch(() => {});
                multipartSessionRef.current = null;
                return { handled: false, fallbackSinglePut: true };
              }
              throw new Error("Missing ETag header from Cloudflare R2 response.");
            }

            completedParts.push({ PartNumber: partNumber, ETag: etag });
            uploadedBytes += chunk.size;
            setProgress(Math.min(99, Math.round((uploadedBytes / fileToUpload.size) * 100)));
            partSuccess = true;
            break;
          } catch (err: any) {
            if (err?.message === "UPLOAD_CANCELLED") {
              throw err;
            }
            lastErr = err;
            if (attempt < MAX_PART_RETRIES) {
              await new Promise((r) => setTimeout(r, 1000 * attempt));
            }
          }
        }

        if (!partSuccess) {
          throw lastErr || new Error(`Failed uploading part ${partNumber} of ${totalParts}`);
        }
      }

      const completeRes = await fetch("/api/uploads/multipart/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, uploadId, parts: completedParts }),
      });

      if (!completeRes.ok) {
        const errData = await completeRes.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to finalize multipart upload");
      }

      multipartSessionRef.current = null;
      setProgress(100);
      setIsUploading(false);
      setUploadedKey(key);
      onUploadSuccess(key);
      return { handled: true };
    } catch (err) {
      if (multipartSessionRef.current) {
        await fetch("/api/uploads/multipart/complete", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(multipartSessionRef.current),
        }).catch(() => {});
        multipartSessionRef.current = null;
      }
      throw err;
    }
  };

  const startDirectUpload = async (fileToUpload: File) => {
    cancelledRef.current = false;
    setIsUploading(true);
    setProgress(0);
    setError(null);

    try {
      // Use chunked multipart upload for large files (> 10MB) so mid-upload network drops auto-retry per chunk
      if (fileToUpload.size > MULTIPART_THRESHOLD_BYTES) {
        const multiResult = await startMultipartUpload(fileToUpload);
        if (multiResult.handled) return;
      }

      // 1. Request presigned PUT URL from server
      const presignRes = await fetch("/api/uploads/presigned-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: fileToUpload.name,
          contentType: fileToUpload.type || "application/octet-stream",
          courseId,
          moduleId,
          lectureId,
        }),
      });

      if (!presignRes.ok) {
        const errData = await presignRes.json();
        throw new Error(errData.error || "Failed to initialize R2 upload");
      }

      const { uploadUrl, key } = await presignRes.json();

      // 2. Direct browser-to-R2 upload with XMLHttpRequest for accurate progress tracking
      const xhr = new XMLHttpRequest();
      xhrRef.current = xhr;
      xhr.timeout = 0;

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percentComplete = Math.round((event.loaded / event.total) * 100);
          setProgress(percentComplete);
        }
      };

      const uploadViaProxy = async () => {
        if (fileToUpload.size > 4.5 * 1024 * 1024) {
          setIsUploading(false);
          setError(
            "Direct Cloudflare R2 upload was interrupted or blocked by CORS, and this video exceeds the 4.5 MB server proxy limit. Please check your R2 CORS settings or network connection and try again."
          );
          return;
        }
        try {
          const formData = new FormData();
          formData.append("file", fileToUpload);
          formData.append("key", key);
          if (courseId) formData.append("courseId", courseId);
          if (moduleId) formData.append("moduleId", moduleId);
          if (lectureId) formData.append("lectureId", lectureId);

          const res = await fetch("/api/upload/proxy", {
            method: "POST",
            body: formData,
          });

          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.error || "Server proxy upload failed");
          }

          const data = await res.json();
          setProgress(100);
          setIsUploading(false);
          setUploadedKey(data.key);
          onUploadSuccess(data.key);
        } catch (proxyErr: any) {
          setIsUploading(false);
          setError(proxyErr?.message || "Upload failed. Please check network or storage settings.");
        }
      };

      xhr.onload = async () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          setProgress(100);
          setIsUploading(false);
          setUploadedKey(key);
          onUploadSuccess(key);
        } else {
          console.warn(`Direct upload returned status ${xhr.status}. Retrying via server proxy...`);
          uploadViaProxy();
        }
      };

      xhr.onerror = () => {
        console.warn("Direct upload blocked or interrupted. Checking proxy fallback...");
        uploadViaProxy();
      };

      xhr.onabort = () => {
        setIsUploading(false);
        setProgress(0);
      };

      xhr.open("PUT", uploadUrl, true);
      xhr.setRequestHeader("Content-Type", fileToUpload.type || "application/octet-stream");
      xhr.send(fileToUpload);
    } catch (err: any) {
      if (err?.message === "UPLOAD_CANCELLED") {
        setIsUploading(false);
        setProgress(0);
        return;
      }
      console.error("Direct upload error:", err);
      setIsUploading(false);
      setError(err?.message || "Failed to upload file to Cloudflare R2.");
    }
  };

  const handleCancel = () => {
    cancelledRef.current = true;
    if (xhrRef.current) {
      xhrRef.current.abort();
    }
    if (multipartSessionRef.current) {
      fetch("/api/uploads/multipart/complete", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(multipartSessionRef.current),
      }).catch(() => {});
      multipartSessionRef.current = null;
    }
    setIsUploading(false);
    setProgress(0);
    setFile(null);
  };

  const getCategoryIcon = () => {
    switch (fileCategory) {
      case "video":
        return <Video className="w-5 h-5 text-purple-600" />;
      case "thumbnail":
        return <ImageIcon className="w-5 h-5 text-amber-600" />;
      default:
        return <FileText className="w-5 h-5 text-blue-600" />;
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
          {getCategoryIcon()}
          <span>{label}</span>
        </label>
        {uploadedKey && !isUploading && (
          <span className="text-[11px] font-bold text-emerald-600 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Uploaded to R2
          </span>
        )}
      </div>

      {/* Dropzone Container */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            handleFileSelect(e.dataTransfer.files[0]);
          }
        }}
        onClick={() => {
          if (!isUploading) {
            fileInputRef.current?.click();
          }
        }}
        className={`relative border-2 border-dashed rounded-2xl p-5 text-center cursor-pointer transition-all ${
          isDragOver
            ? "border-[#5B32D6] bg-purple-50/60"
            : uploadedKey
            ? "border-emerald-200 bg-emerald-50/30 hover:border-emerald-300"
            : "border-gray-300 bg-white hover:border-[#5B32D6]/60 hover:bg-gray-50/60"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files[0]) {
              handleFileSelect(e.target.files[0]);
            }
            e.target.value = "";
          }}
          disabled={isUploading}
        />

        {isUploading ? (
          <div className="space-y-3 py-2" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-gray-700 truncate max-w-[200px]">
                {file?.name || "Uploading..."}
              </span>
              <span className="text-[#5B32D6]">{progress}%</span>
            </div>
            {/* Progress Bar */}
            <div className="w-full bg-gray-200 h-2 rounded-full overflow-hidden">
              <div
                className="bg-gradient-to-r from-[#5B32D6] to-[#7B52F6] h-full transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-gray-500">
              <span className="flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin text-[#5B32D6]" />
                Uploading directly to Cloudflare R2...
              </span>
              <button
                type="button"
                onClick={handleCancel}
                className="text-rose-600 hover:underline font-bold"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : uploadedKey ? (
          <div className="flex items-center justify-between py-1">
            <div className="flex items-center gap-3 text-left min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-gray-800 truncate">
                  {file?.name || uploadedKey.split("/").pop()}
                </div>
                <div className="text-[10px] font-mono text-gray-400 truncate">
                  {uploadedKey}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="text-xs font-bold text-[#5B32D6] hover:underline px-3 py-1 bg-white rounded-lg border border-gray-200 shadow-sm shrink-0"
            >
              Replace
            </button>
          </div>
        ) : (
          <div className="space-y-1.5 py-1">
            <UploadCloud className="w-8 h-8 text-gray-400 mx-auto" />
            <div className="text-xs font-bold text-gray-700">
              Click to select or drag and drop
            </div>
            <p className="text-[11px] text-gray-400">
              {accept} (up to {maxSizeMB}MB)
            </p>
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 p-2.5 rounded-xl bg-rose-50 text-rose-700 text-xs border border-rose-100">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
