// Who is logged in. This is the only data shared by the whole app, so it lives in Redux.
import { createSlice } from '@reduxjs/toolkit';
import { clearSession, getSession, saveSession } from '../utils/session';

// Start from what was saved, so a page refresh keeps the user logged in.
const saved = getSession();

const authSlice = createSlice({
  name: 'auth',
  initialState: {
    user: saved?.user || null,
  },
  reducers: {
    loggedIn(state, action) {
      const { user, token } = action.payload;
      state.user = { id: user._id, name: user.name, email: user.email, role: user.role };
      saveSession({ user: { ...state.user }, token });
    },
    loggedOut(state) {
      state.user = null;
      clearSession();
    },
  },
});

export const { loggedIn, loggedOut } = authSlice.actions;
export default authSlice.reducer;
