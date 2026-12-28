import React from 'react';
import {
  Activity, AlertCircle, AlertTriangle, Archive, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bell, BellOff, BellRing,
  BellDot, CircleDot, Flag, Heart, Reply, VolumeX,
  Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, Code2, Copy,
  CornerDownRight, Database, Download, ExternalLink, Eye, EyeOff, FileJson, Gauge, Globe, HardDrive,
  Hash, History, Home, Info, KeyRound, Layers, LayoutDashboard, LayoutGrid, Link2, Linkedin, Loader2,
  Lock, LogOut, Mail, Megaphone, Menu, MessageSquare, MessageSquareHeart, MoreHorizontal, Moon, Pause, Pencil,
  Play, Plus, Power, RefreshCw, Rocket, RotateCcw, RotateCw, Save, ScrollText, Search, Send, Settings,
  Sparkles,
  Monitor,
  Settings2, Shield, ShieldCheck, SmilePlus, Star, Sun, Trash2, User, UserCheck, UserPlus,
  UserX, Users, Webhook, Workflow, Wrench, X,
} from 'lucide-react';

// Single icon map for the whole app. Add new icons here, never import Lucide directly elsewhere.
export const ICONS = {
  Activity,
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bell,
  BellOff,
  BellRing,
  BellDot,
  CircleDot,
  Flag,
  Heart,
  Reply,
  VolumeX,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  CornerDownRight,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileJson,
  Gauge,
  Globe,
  HardDrive,
  Hash,
  History,
  Home,
  Info,
  KeyRound,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  Link2,
  Linkedin,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  MessageSquare,
  MessageSquareHeart,
  Monitor,
  MoreHorizontal,
  Moon,
  Pause,
  Pencil,
  Play,
  Plus,
  Power,
  RefreshCw,
  Rocket,
  RotateCcw,
  RotateCw,
  Save,
  ScrollText,
  Search,
  Send,
  Settings,
  Settings2,
  Shield,
  ShieldCheck,
  SmilePlus,
  Sparkles,
  Star,
  Sun,
  Trash2,
  User,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  Webhook,
  Workflow,
  Wrench,
  X,
};

// Lucide sizes used across the app: 16, 20 and 24 px. One stroke value everywhere.
export const ICON_SIZES = { sm: 16, md: 20, lg: 24 };
export const ICON_STROKE = 1.75;

function normalizeSize(size) {
  if (typeof size === 'string' && ICON_SIZES[size]) return ICON_SIZES[size];
  const value = Number(size);
  if (!Number.isFinite(value)) return ICON_SIZES.sm;
  if (value <= 16) return ICON_SIZES.sm;
  if (value <= 20) return ICON_SIZES.md;
  return ICON_SIZES.lg;
}

export function Icon({ name, size = 'sm', label = '', className = '' }) {
  const Glyph = ICONS[name] || Info;
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' };
  return (
    <Glyph
      size={normalizeSize(size)}
      strokeWidth={ICON_STROKE}
      className={className || undefined}
      {...a11y}
   />
  );
}

export default Icon;
