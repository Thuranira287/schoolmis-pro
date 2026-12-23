export function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch((err) => {
      const status = err.statusCode || 400;
      res.status(status).json({ error: err.message || 'Unexpected error.' });
    });
  };
}
