import React from 'react';
import { Linkedin } from 'lucide-react';
import { Modal } from './ui.jsx';
import { LogoMark } from './Logo.jsx';
import { APP_VERSION, LINKEDIN_PROFILE_URL } from './MoreSection.jsx';

export default function AboutSheet({ open, onClose }) {
  return (
    <Modal open={open} onClose={onClose} title="About me" subtitle="FlowTeams" size="sm" className="about-sheet">
      <div className="about-sheet-body">
        <div className="about-sheet-logo">
          <LogoMark size={64} variant="color" draw glow label="FlowTeams logo" />
        </div>
        <p className="about-credit">
          Designed and built by <strong>Hakeem Mohammad Danish</strong>, Cloud Infrastructure Services, Cognizant
        </p>
        <p className="about-note">Personal project, not an official Cognizant product</p>
        <a
          className="btn btn-primary btn-md about-linkedin"
          href={LINKEDIN_PROFILE_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Linkedin size={17} aria-hidden="true" />
          <span>Connect on LinkedIn</span>
        </a>
        <p className="about-version">FlowTeams version {APP_VERSION}</p>
      </div>
    </Modal>
  );
}
