// The starting point: loads the styles and puts the app on the page.
import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import { BrowserRouter } from 'react-router-dom';

import AppRoutes from './(routes)/AppRoutes';
import { setSessionExpiredHandler } from './api/client';
import { store } from './redux/store';
import { loggedOut } from './redux/authSlice';

import './globals.css';
import './styles/layout.css';
import './styles/forms.css';
import './styles/tables.css';

// When the server says the token is no longer valid, log the user out.
setSessionExpiredHandler(() => store.dispatch(loggedOut()));

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Provider store={store}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </Provider>
  </React.StrictMode>
);
