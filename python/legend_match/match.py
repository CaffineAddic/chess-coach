"""Match a player's style to the legends. Each player is described by how unusual they are among their own kind:
legends against the other legends, you against players at your rating. Only then are the two compared."""
import numpy as np
from features import AREAS, NAMES

IX = {k: [NAMES.index(f) for f in fs] for k, (_, fs) in AREAS.items()}


def center_scale(games):
    """Average and true spread between players. The part of the spread that is only luck from few games is removed."""
    m = np.array([np.nanmean(g, 0) for g in games])
    noise = np.array([np.nanvar(g, 0, ddof=1) / np.maximum(1, (~np.isnan(g)).sum(0)) for g in games])
    var = np.var(m, 0, ddof=1); true = np.maximum(var - noise.mean(0), 0.15 * var)
    return np.median(m, 0), np.sqrt(true)


def zscores(games, center, scale):
    """How unusual a player is on each feature, in standard deviations, pulled toward 0 when the evidence is thin."""
    m = np.nanmean(games, 0); se2 = np.nanvar(games, 0, ddof=1) / np.maximum(1, (~np.isnan(games)).sum(0))
    z = (m - center) / scale
    return np.clip(z * scale ** 2 / (scale ** 2 + se2), -3, 3)


def whitener(Z, ridge=1.0):
    """Features overlap (few pieces left goes with early endgames). This stops one habit from being counted several times."""
    C = np.cov(Z.T); w, v = np.linalg.eigh(C + ridge * np.eye(len(C)))
    return v @ np.diag(w ** -0.5) @ v.T


def similarity(z, legends, W=None):
    """Cosine similarity: do the unusual habits point the same way? 1 is identical, 0 unrelated, -1 opposite."""
    W = np.eye(len(z)) if W is None else W
    a = W @ z; B = legends @ W.T
    return B @ a / (np.linalg.norm(a) * np.linalg.norm(B, axis=1) + 1e-9)


def overall(z, Z):
    """The overall match is the average of the four parts, so one extreme opening habit can't decide it alone."""
    return np.mean([similarity(z[i], Z[:, i], whitener(Z[:, i])) for i in IX.values()], 0)


def normal_at(pop, rating, speed):
    """What is normal at this rating and speed, read off between the measured bands."""
    pts = [(b, c) for b, c in zip(pop["bands"], pop["center"][speed or "rapid"]) if c]; r = min(max(rating or 1500, pts[0][0]), pts[-1][0])
    for (b0, c0), (b1, c1) in zip(pts, pts[1:]):
        if r <= b1: t = (r - b0) / (b1 - b0); return np.array(c0) * (1 - t) + np.array(c1) * t


def normal_for(pop, ratings_speeds):
    """The same, averaged over all of a player's games."""
    return np.mean([normal_at(pop, r, s) for r, s in ratings_speeds], 0)
