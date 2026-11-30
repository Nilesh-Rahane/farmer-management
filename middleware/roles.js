// Role-based authorization middleware
const { logAuditEvent } = require('../utils/auditLogger');

const getResolvedActiveRole = (req) => {
  if (req.needsRoleSelection) return null;
  if (req.activeRole) return req.activeRole;
  if (req.tokenRole) return req.tokenRole;
  return req.user?.role || null;
};

const getAllowedRoles = (req) => {
  if (Array.isArray(req.userRoles) && req.userRoles.length > 0) {
    return req.userRoles;
  }
  if (req.user && typeof req.user.getEffectiveRoles === 'function') {
    return req.user.getEffectiveRoles();
  }
  return req.user?.role ? [req.user.role] : [];
};

const requireFarmer = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required',
    });
  }

  const activeRole = getResolvedActiveRole(req);
  const allowedRoles = getAllowedRoles(req);

  if (req.needsRoleSelection || !activeRole) {
    return res.status(403).json({
      success: false,
      message: 'Role selection required before accessing Farmer Dashboard resources',
    });
  }

  if (activeRole !== 'farmer' || !allowedRoles.includes('farmer')) {
    logAuditEvent(req, { action: 'UNAUTHORIZED_FARMER_ROUTE', status: 'denied', details: { activeRole } });
    return res.status(403).json({
      success: false,
      message: 'Access denied: Farmer privileges required for this action',
    });
  }

  next();
};

const requireWorker = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required',
    });
  }

  const activeRole = getResolvedActiveRole(req);
  const allowedRoles = getAllowedRoles(req);

  if (req.needsRoleSelection || !activeRole) {
    return res.status(403).json({
      success: false,
      message: 'Role selection required before accessing Worker Dashboard resources',
    });
  }

  if (activeRole !== 'worker' || !allowedRoles.includes('worker')) {
    logAuditEvent(req, { action: 'UNAUTHORIZED_WORKER_ROUTE', status: 'denied', details: { activeRole } });
    return res.status(403).json({
      success: false,
      message: 'Access denied: Worker privileges required for this action',
    });
  }

  next();
};

module.exports = {
  requireFarmer,
  requireWorker,
};
