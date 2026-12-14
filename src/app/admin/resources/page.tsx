"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { UploadContentModal } from "@/components/admin/UploadContentModal";
import { LectureRecord, ResourceRecord } from "@/types/lms";
import { formatDuration } from "@/lib/utils/formatDuration";
import {
  FileText,
  Video,
  Trash2,
  Search,
  RefreshCw,
  ExternalLink,
  Plus,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FolderOpen,
} from "lucide-react";

type FilterType = "all" | "video" | "pdf";

interface DeleteTarget {
  itemType: "lecture" | "resource";
  id: string;
  title: string;
}

export default function AdminFreeResourcesPage() {
  const [freeLectures, setFreeLectures] = useState<LectureRecord[]>([]);
  const [freeResources, setFreeResources] = useState<ResourceRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState<FilterType>("all");
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [isSyncingDurations, setIsSyncingDurations] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [notification, setNotification] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const needsDurationSync = (d?: string | null) => {
    const val = (d || "").trim();
    return !val || val === "0:00" || val === "00:00" || val === "45 mins" || val === "45:00";
  };

  const detectVideoDuration = (streamUrl: string): Promise<number> => {
    return new Promise((resolve) => {
      try {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.muted = true;
        let done = false;
        const finish = (sec: number) => {
          if (done) return;
          done = true;
          video.src = "";
          resolve(sec);
        };
        const timer = setTimeout(() => finish(0), 6000);
        video.onloadedmetadata = () => {
          clearTimeout(timer);
          finish(Math.round(video.duration || 0));
        };
        video.onerror = () => {
          clearTimeout(timer);
          finish(0);
        };
        video.src = streamUrl;
      } catch {
        resolve(0);
      }
    });
  };

  const syncMissingDurations = async (lecturesList: LectureRecord[], showBanner = false) => {
    const targets = lecturesList.filter((l) => needsDurationSync(l.duration));
    if (targets.length === 0) return;

    setIsSyncingDurations(true);
    let updatedCount = 0;

    try {
      for (const lec of targets) {
        try {
          const accessRes = await fetch(`/api/content/access?type=lecture&id=${lec.id}`);
          if (!accessRes.ok) continue;
          const accessData = await accessRes.json();
          if (!accessData.streamUrl) continue;

          const sec = await detectVideoDuration(accessData.streamUrl);
          if (sec > 0) {
            const saveRes = await fetch(`/api/lectures/${lec.id}/duration`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ durationSeconds: sec }),
            });
            if (saveRes.ok) {
              const saveData = await saveRes.json();
              if (saveData.duration) {
                updatedCount++;
                setFreeLectures((prev) =>
                  prev.map((item) =>
                    item.id === lec.id ? { ...item, duration: saveData.duration } : item
                  )
                );
              }
            }
          }
        } catch {
          // continue to next lecture
        }
      }

      if (showBanner && updatedCount > 0) {
        setNotification({
          type: "success",
          message: `Synced actual video duration for ${updatedCount} lecture(s).`,
        });
      }
    } finally {
      setIsSyncingDurations(false);
    }
  };

  const fetchFreeContent = async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/content/manage");
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to load free resources");
      }

      const lectures: LectureRecord[] = (data.lectures || []).filter(
        (l: LectureRecord) => l.access_type === "free"
      );
      const resources: ResourceRecord[] = (data.resources || []).filter(
        (r: ResourceRecord) => r.access_type === "free"
      );

      setFreeLectures(lectures);
      setFreeResources(resources);

      // Automatically detect & persist real video lengths for any 0:00 / 45:00 entries
      syncMissingDurations(lectures, false);
    } catch (err: any) {
      setNotification({
        type: "error",
        message: err?.message || "Failed to load free resources.",
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchFreeContent();
  }, []);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setNotification(null);

    try {
      const res = await fetch(
        `/api/content/manage?itemType=${deleteTarget.itemType}&id=${encodeURIComponent(
          deleteTarget.id
        )}`,
        { method: "DELETE" }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to delete item");
      }

      if (deleteTarget.itemType === "lecture") {
        setFreeLectures((prev) => prev.filter((l) => l.id !== deleteTarget.id));
      } else {
        setFreeResources((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      }

      setNotification({
        type: "success",
        message: `"${deleteTarget.title}" was deleted permanently.`,
      });
      setDeleteTarget(null);
    } catch (err: any) {
      setNotification({
        type: "error",
        message: err?.message || "Failed to delete item.",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleTogglePublish = async (
    itemType: "lecture" | "resource",
    id: string,
    currentlyPublished: boolean,
    title: string
  ) => {
    setTogglingId(id);
    setNotification(null);
    try {
      const res = await fetch("/api/content/manage", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemType,
          id,
          isPublished: !currentlyPublished,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to update status");
      }

      if (itemType === "lecture") {
        setFreeLectures((prev) =>
          prev.map((l) => (l.id === id ? { ...l, is_published: !currentlyPublished } : l))
        );
      } else {
        setFreeResources((prev) =>
          prev.map((r) => (r.id === id ? { ...r, is_published: !currentlyPublished } : r))
        );
      }

      setNotification({
        type: "success",
        message: `"${title}" is now ${!currentlyPublished ? "Published" : "Draft"}.`,
      });
    } catch (err: any) {
      setNotification({
        type: "error",
        message: err?.message || "Failed to update publishing status.",
      });
    } finally {
      setTogglingId(null);
    }
  };

  const q = search.trim().toLowerCase();

  const filteredLectures =
    filterType === "pdf"
      ? []
      : freeLectures.filter(
          (l) =>
            !q ||
            l.title.toLowerCase().includes(q) ||
            (l.chapter || "").toLowerCase().includes(q) ||
            (l.description || "").toLowerCase().includes(q)
        );

  const filteredResources =
    filterType === "video"
      ? []
      : freeResources.filter(
          (r) =>
            !q ||
            r.title.toLowerCase().includes(q) ||
            (r.category_label || "").toLowerCase().includes(q) ||
            (r.description || "").toLowerCase().includes(q)
        );

  const totalCount = filteredLectures.length + filteredResources.length;

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <AdminHeader
          title="Free Resources"
          subtitle="Manage and delete free demo video lectures and free PDF study notes shown on the public Free Resources page."
        />
        <div className="flex items-center gap-2.5 shrink-0">
          <Link
            href="/resources"
            target="_blank"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700 hover:bg-gray-50 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>View Public Page</span>
          </Link>
          <button
            type="button"
            onClick={() => setIsUploadOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#5B32D6] hover:bg-[#4E2EC2] text-white text-xs font-bold transition shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Upload Content</span>
          </button>
        </div>
      </div>

      {notification && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border text-xs font-semibold ${
            notification.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{notification.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotification(null)}
            className="underline text-[11px] font-bold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="bg-white rounded-3xl p-4 sm:p-5 border border-gray-200/80 shadow-sm flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setFilterType("all")}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              filterType === "all"
                ? "bg-[#5B32D6] text-white"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"
            }`}
          >
            All ({freeLectures.length + freeResources.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterType("video")}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
              filterType === "video"
                ? "bg-[#5B32D6] text-white"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"
            }`}
          >
            <Video className="w-3.5 h-3.5" />
            <span>Free Videos ({freeLectures.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setFilterType("pdf")}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
              filterType === "pdf"
                ? "bg-[#5B32D6] text-white"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Free PDFs ({freeResources.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search free videos or PDFs..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-xs focus:outline-none focus:border-[#5B32D6]"
            />
          </div>
          <button
            type="button"
            onClick={fetchFreeContent}
            disabled={isLoading}
            title="Refresh"
            className="p-2 rounded-xl border border-gray-200 text-gray-600 hover:bg-gray-50 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Content List */}
      {isLoading ? (
        <div className="bg-white rounded-3xl p-12 border border-gray-200/80 flex items-center justify-center gap-2.5 text-sm font-semibold text-gray-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#5B32D6]" />
          <span>Loading free resources...</span>
        </div>
      ) : totalCount === 0 ? (
        <div className="bg-white rounded-3xl p-12 border border-gray-200/80 text-center space-y-2">
          <FolderOpen className="w-8 h-8 text-gray-300 mx-auto" />
          <div className="text-sm font-bold text-gray-700">No free resources found</div>
          <p className="text-xs text-gray-400">
            Upload a free demo lecture or free PDF note to see it listed here.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Free Video Lectures Section */}
          {filteredLectures.length > 0 && (
            <div className="bg-white rounded-3xl p-5 sm:p-6 border border-gray-200/80 shadow-sm space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <h2 className="text-sm font-black text-[#16141B] uppercase tracking-wider flex items-center gap-2">
                  <Video className="w-4 h-4 text-[#5B32D6]" />
                  <span>Free Video Lectures ({filteredLectures.length})</span>
                </h2>
                {filteredLectures.some((l) => needsDurationSync(l.duration)) && (
                  <button
                    type="button"
                    disabled={isSyncingDurations}
                    onClick={() => syncMissingDurations(freeLectures, true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 text-[#5B32D6] text-xs font-bold transition cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncingDurations ? "animate-spin" : ""}`} />
                    <span>{isSyncingDurations ? "Detecting Durations..." : "Sync Video Durations"}</span>
                  </button>
                )}
              </div>

              <div className="divide-y divide-gray-100">
                {filteredLectures.map((lecture) => (
                  <div
                    key={lecture.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-purple-50 text-[#5B32D6]">
                          Video
                        </span>
                        <span className="text-sm font-bold text-[#16141B] truncate">
                          {lecture.title}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            lecture.is_published
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-gray-100 text-gray-600"
                          }`}
                        >
                          {lecture.is_published ? "Published" : "Draft"}
                        </span>
                      </div>
                      <div className="text-xs text-gray-500 flex items-center gap-3 flex-wrap">
                        {lecture.chapter && <span>Chapter: {lecture.chapter}</span>}
                        {lecture.duration && <span>Duration: {formatDuration(lecture.duration)}</span>}
                        {lecture.course_id && <span>Batch: {lecture.course_id}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={togglingId === lecture.id}
                        onClick={() =>
                          handleTogglePublish("lecture", lecture.id, Boolean(lecture.is_published), lecture.title)
                        }
                        className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
                          lecture.is_published
                            ? "bg-gray-50 hover:bg-gray-100 text-gray-700 border-gray-200"
                            : "bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border-emerald-200 hover:border-emerald-600"
                        }`}
                      >
                        {togglingId === lecture.id && <Loader2 className="w-3 h-3 animate-spin" />}
                        <span>{lecture.is_published ? "Move to Draft" : "Publish Now"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({
                            itemType: "lecture",
                            id: lecture.id,
                            title: lecture.title,
                          })
                        }
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 hover:border-rose-600 text-xs font-bold transition shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Video</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Free PDFs / Study Notes Section */}
          {filteredResources.length > 0 && (
            <div className="bg-white rounded-3xl p-5 sm:p-6 border border-gray-200/80 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black text-[#16141B] uppercase tracking-wider flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#5B32D6]" />
                  <span>Free PDFs &amp; Study Notes ({filteredResources.length})</span>
                </h2>
              </div>

              <div className="divide-y divide-gray-100">
                {filteredResources.map((resource) => (
                  <div
                    key={resource.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-50 text-amber-700">
                          {resource.file_format || "PDF"}
                        </span>
                        <span className="text-sm font-bold text-[#16141B] truncate">
                          {resource.title}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            resource.is_published
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-gray-100 text-gray-600"
                          }`}
                        >
                          {resource.is_published ? "Published" : "Draft"}
                        </span>
                      </div>
                      <div className="text-xs text-gray-500 flex items-center gap-3 flex-wrap">
                        {resource.category_label && <span>Category: {resource.category_label}</span>}
                        {resource.course_id && <span>Batch: {resource.course_id}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={togglingId === resource.id}
                        onClick={() =>
                          handleTogglePublish("resource", resource.id, Boolean(resource.is_published), resource.title)
                        }
                        className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
                          resource.is_published
                            ? "bg-gray-50 hover:bg-gray-100 text-gray-700 border-gray-200"
                            : "bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border-emerald-200 hover:border-emerald-600"
                        }`}
                      >
                        {togglingId === resource.id && <Loader2 className="w-3 h-3 animate-spin" />}
                        <span>{resource.is_published ? "Move to Draft" : "Publish Now"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({
                            itemType: "resource",
                            id: resource.id,
                            title: resource.title,
                          })
                        }
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 hover:border-rose-600 text-xs font-bold transition shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete PDF</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <ConfirmationModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        onConfirm={handleConfirmDelete}
        title={deleteTarget?.itemType === "lecture" ? "Delete Free Video" : "Delete Free PDF"}
        itemName={deleteTarget?.title}
        message="Are you sure you want to permanently delete this free resource? Its file and metadata will be removed from Cloudflare R2 and Supabase."
        confirmLabel="Delete Permanently"
        isLoading={isDeleting}
      />

      {/* Upload Content Modal */}
      <UploadContentModal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        onSuccess={() => {
          fetchFreeContent();
        }}
      />
    </div>
  );
}
