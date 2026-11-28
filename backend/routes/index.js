// Router groups keyed by component. Each Lambda mounts only its own group.
module.exports = {
  auth: [
    { path: '/api/auth', router: require('./authRoutes') },
    { path: '/api/users', router: require('./userRoutes') },
  ],
  events: [
    { path: '/api/venues', router: require('./venueRoutes') },
    { path: '/api/events', router: require('./eventRoutes') },
  ],
  registrations: [
    { path: '/api/registrations', router: require('./registrationRoutes') },
    { path: '/api/feedback', router: require('./feedbackRoutes') },
  ],
  notifications: [
    { path: '/api/notifications', router: require('./notificationRoutes') },
    { path: '/api/reports', router: require('./reportRoutes') },
  ],
};
