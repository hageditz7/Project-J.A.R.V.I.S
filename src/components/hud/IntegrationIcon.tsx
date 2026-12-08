"use client";

import {
  Calendar,
  Contact,
  Hash,
  HardDrive,
  Mail,
  MessageCircle,
  Notebook,
  Send,
  Trello,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = {
  mail: Mail,
  calendar: Calendar,
  "hard-drive": HardDrive,
  "message-circle": MessageCircle,
  hash: Hash,
  send: Send,
  users: Users,
  notebook: Notebook,
  trello: Trello,
  contact: Contact,
};

export function IntegrationIcon({
  icon,
  className,
}: {
  icon: string;
  className?: string;
}) {
  const Icon = ICONS[icon] ?? Mail;
  return <Icon className={cn("h-4 w-4", className)} strokeWidth={1.75} />;
}
