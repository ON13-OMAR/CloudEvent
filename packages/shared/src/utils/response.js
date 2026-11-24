const ok = (res, body) => res.status(200).json(body);
const created = (res, body) => res.status(201).json(body);
const accepted = (res, body) => res.status(202).json(body);
const noContent = (res) => res.status(204).end();

module.exports = { ok, created, accepted, noContent };
