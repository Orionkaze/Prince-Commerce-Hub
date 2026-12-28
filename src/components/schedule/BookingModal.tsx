"use client";

import React, { useState } from "react";
import { Modal } from "../ui/Modal";
import { Button } from "../ui/Button";
import { ScheduleItem } from "@/types";
import { CheckCircle2, Calendar, Clock, UserCheck, BookOpen, MessageCircle } from "lucide-react";
import confetti from "canvas-confetti";
import {
  buildWhatsAppUrl,
  openWhatsAppWithMessage,
  WHATSAPP_DISPLAY_NUMBER,
} from "@/lib/whatsapp/links";

interface BookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedSlot: ScheduleItem | null;
}

export function BookingModal({
  isOpen,
  onClose,
  selectedSlot,
}: BookingModalProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [whatsappUrl, setWhatsappUrl] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !email || !selectedSlot) return;

    const enquiryText = [
      "Hello Parvesh Sir, I want to reserve a seat / enquire about a batch:",
      "",
      `*Course:* ${selectedSlot.courseName} (${selectedSlot.level})`,
      `*Schedule:* ${selectedSlot.days} (${selectedSlot.time} IST)`,
      `*Student Name:* ${name.trim()}`,
      `*Email:* ${email.trim()}`,
      phone.trim() ? `*Phone:* ${phone.trim()}` : null,
      notes.trim() ? `*Notes:* ${notes.trim()}` : null,
    ]
      .filter((line): line is string => line !== null)
      .join("\n");

    const url = openWhatsAppWithMessage(enquiryText);
    setWhatsappUrl(url);

    setIsSubmitting(true);
    setTimeout(() => {
      setIsSubmitting(false);
      setIsSuccess(true);
      try {
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 },
        });
      } catch {
        // Safe fallback
      }
    }, 300);
  };

  const handleReset = () => {
    setIsSuccess(false);
    setName("");
    setEmail("");
    setPhone("");
    setNotes("");
    setWhatsappUrl("");
    onClose();
  };

  if (!selectedSlot) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleReset}
      title={isSuccess ? "Enrollment Reserved!" : `Reserve Seat — ${selectedSlot.courseName}`}
      maxWidth="max-w-xl"
    >
      {isSuccess ? (
        <div className="text-center py-6 space-y-4">
          <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-9 h-9 stroke-[2.5]" />
          </div>
          <h4 className="text-2xl font-bold text-[#16141B]">You're all set, {name}!</h4>
          <p className="text-sm text-neutral-600 max-w-md mx-auto leading-relaxed">
            Your seat reservation details for{" "}
            <strong>{selectedSlot.courseName} ({selectedSlot.level})</strong> are ready to send on WhatsApp ({WHATSAPP_DISPLAY_NUMBER}).
          </p>
          <div className="p-4 rounded-2xl bg-[#F7F7F9] max-w-sm mx-auto text-left text-xs space-y-1 text-neutral-700">
            <div><strong>Schedule:</strong> {selectedSlot.days} ({selectedSlot.time} IST)</div>
            <div><strong>Batch:</strong> {selectedSlot.level}</div>
            <div><strong>Educator:</strong> Parvesh Kumar (Prime Commerce Hub)</div>
          </div>
          <div className="pt-4 flex flex-wrap items-center justify-center gap-3">
            <a
              href={whatsappUrl || buildWhatsAppUrl("Hello Parvesh Sir, I want to reserve a seat.")}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition shadow-sm"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Send on WhatsApp</span>
            </a>
            <Button variant="purple" onClick={handleReset}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Selected Slot Summary Card */}
          <div className="p-4 rounded-2xl bg-[#ECE8FA] text-[#16141B] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#5B32D6]">
                {selectedSlot.courseName}
              </span>
              <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-white text-[#5B32D6]">
                {selectedSlot.level}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs text-neutral-700 pt-1">
              <div className="flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-neutral-500" />
                <span>{selectedSlot.days}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-neutral-500" />
                <span>{selectedSlot.time} IST</span>
              </div>
              <div className="flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-neutral-500" />
                <span>{selectedSlot.startDate}</span>
              </div>
              <div className="flex items-center gap-1.5 font-bold text-[#16141B]">
                <BookOpen className="w-3.5 h-3.5 text-[#5B32D6]" />
                <span>Prime Commerce Hub</span>
              </div>
            </div>
          </div>

          {/* Form Fields */}
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1.5 uppercase tracking-wider">
                Student Full Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Rahul Sharma"
                className="w-full px-4 py-2.5 rounded-xl border border-neutral-200 focus:outline-none focus:ring-2 focus:ring-[#5B32D6] text-sm text-[#16141B]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1.5 uppercase tracking-wider">
                Email Address *
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-4 py-2.5 rounded-xl border border-neutral-200 focus:outline-none focus:ring-2 focus:ring-[#5B32D6] text-sm text-[#16141B]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1.5 uppercase tracking-wider">
                Phone / WhatsApp Number (Optional)
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full px-4 py-2.5 rounded-xl border border-neutral-200 focus:outline-none focus:ring-2 focus:ring-[#5B32D6] text-sm text-[#16141B]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1.5 uppercase tracking-wider">
                Your Academic Goals or Current Topic (Optional)
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Preparing for Class 12 CBSE Board Exams, need help with Partnership accounts..."
                className="w-full px-4 py-2 rounded-xl border border-neutral-200 focus:outline-none focus:ring-2 focus:ring-[#5B32D6] text-sm text-[#16141B]"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-neutral-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-semibold text-neutral-600 hover:text-neutral-900 cursor-pointer"
            >
              Cancel
            </button>
            <Button type="submit" variant="purple" size="md">
              {isSubmitting ? "Opening WhatsApp..." : "Confirm & Send on WhatsApp"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
