import React from 'react';
import { Modal } from './ui.jsx';
import { LogoMark } from './Logo.jsx';
import { APP_VERSION, LINKEDIN_PROFILE_URL } from './MoreSection.jsx';
import { Icon } from './Icon.jsx';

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
          <Icon name="Linkedin" size={17} />
          <span>Connect on LinkedIn</span>
        </a>
        <p className="about-version">FlowTeams version {APP_VERSION}</p>
      </div>
    </Modal>
  );
}
