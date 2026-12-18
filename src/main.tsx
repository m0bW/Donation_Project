import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { prepareApi } from './lib/api';
import './index.css';

const root = createRoot(document.getElementById('root')!);

prepareApi()
  .catch((err) => console.error(err))
  .finally(() => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
