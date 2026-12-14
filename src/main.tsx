/**
 * @file Frontend entrypoint mounting the Dusk Slate KumaNode React SPA.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { WorkspaceProvider } from './state/workspace-context.tsx';
import './styles/tokens.css';
import './styles/app.css';
import './styles/rules.css';
import './styles/proposals.css';
import './styles/media-viewer.css';
import './styles/sidebar.css';
import './styles/dependencies.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <WorkspaceProvider>
        <App />
      </WorkspaceProvider>
    </StrictMode>,
  );
}
