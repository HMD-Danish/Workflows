import React from 'react';
import { Modal } from './ui.jsx';
import { LogoMark } from './Logo.jsx';
import ProfileCard from './ProfileCard.jsx';
import { APP_VERSION, LINKEDIN_PROFILE_URL } from '../lib/site.js';
import { Icon } from './Icon.jsx';

export default function AboutSheet({ open, onClose, user = null, onFeedback }) {
  return (
    <Modal open={open} onClose={onClose} title="About me" subtitle="FlowTeams" size="sm" className="about-sheet">
      <div className="about-sheet-body">
        {user && (
          <ProfileCard
            user={user}
            showActions={false}
            className="about-profile-card"
          />
        )}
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
        {onFeedback && (
          <button type="button" className="btn btn-secondary btn-md about-feedback" onClick={onFeedback}>
            <Icon name="MessageSquareHeart" size={17} />
            <span>Give feedback</span>
          </button>
        )}
        <p className="about-version">FlowTeams version {APP_VERSION}</p>
      </div>
    </Modal>
  );
}
