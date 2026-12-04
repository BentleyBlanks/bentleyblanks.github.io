"""Finish the visible wood contact and the decorative relief on the game prop."""

import argparse
from hashlib import sha256
import json
from pathlib import Path

import numpy as np

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import TAIL
from Script_HanYangFrontReturn import WritePart
from Script_HanYangRearContourFit import FaceNormals, FitSurfaceFrames, WeldPoints
from Script_HanYangRearExteriorPhoto import STOCK
from Script_HanYangRearRoundProfiles import NEAR_REVIEW, OPPOSITE_REVIEW, ROTATION, ReviewProjection
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangStockGrain import BakeStock
from Script_HanYangTailSurfaceRefine import ChooseEdges, EdgeData, Subdivide
from Script_HanYangWearAndEdges import MODEL, REPORT, PartStreams, ReadAsset, Smoothstep


BASE = '173R-20261203R87'
BASE_SHA256 = '1743ccebdcf01fcdfb3585e622f5605c378d5aa9d497b6e5ef76c03e2dfb2109'
VERSION = '173R-20261205R88'
ABOVE_REVIEW = (2.4, 1.27, 0., 9000., (665., 350.))
SHOULDER_BUDGET = 18

# Small translations derived from the game render's relative depth.
WOOD_CONTACT = {
    23475: .000013470050389438744,
    23470: .000044901151896825266,
    5121: .00020417581181356542,
}


def FinishWood(streams, _indices):
    points = streams['POSITION'].astype(float)
    leaders, groups = WeldPoints(points)
    shift = np.zeros(len(leaders))
    for vertex, amount in WOOD_CONTACT.items():
        shift[groups[vertex]] = amount
    yaw, pitch, *_ = NEAR_REVIEW
    direction = ROTATION.T @ np.array([np.sin(yaw)*np.cos(pitch), np.sin(pitch), np.cos(yaw)*np.cos(pitch)])
    fitted = (points + shift[groups, None]*direction).astype('f4')
    return {**streams, 'POSITION':fitted}, int(np.count_nonzero(shift[groups]))


def Unit(vectors):
    return vectors / np.maximum(np.linalg.norm(vectors, axis=-1, keepdims=True), 1.e-14)


def CornerWeightedNormals(points, faces, groups):
    corners = points[faces]
    faceNormals = Unit(FaceNormals(points, faces))
    totals = np.zeros((int(groups.max())+1, 3))
    for corner in range(3):
        first = Unit(corners[:, (corner+1)%3]-corners[:, corner])
        second = Unit(corners[:, (corner+2)%3]-corners[:, corner])
        angles = np.arccos(np.clip((first*second).sum(1), -1., 1.))
        np.add.at(totals, groups[faces[:, corner]], faceNormals*angles[:, None])
    return Unit(totals)[groups]


def CarrySurfaceFrames(streams, fitted, faces):
    points = streams['POSITION'].astype(float)
    normal = streams['NORMAL'].astype(float)
    # Share smooth normals across UV seams and preserve authored hard edges.
    keys = np.column_stack((np.rint(points*1.e7), np.rint(normal*1.e5))).astype(np.int64)
    _, groups = np.unique(keys, axis=0, return_inverse=True)
    before = CornerWeightedNormals(points, faces, groups)
    after = CornerWeightedNormals(fitted['POSITION'].astype(float), faces, groups)
    active = np.linalg.norm(after-before, axis=1) > 1.e-6
    cross = np.cross(before[active], after[active])
    cosine = (before[active]*after[active]).sum(1)[:, None]
    assert np.all(cosine > -.99)

    def Rotate(vectors):
        step = np.cross(cross, vectors)
        return Unit(vectors + step + np.cross(cross, step)/(1.+cosine))

    normals = streams['NORMAL'].copy()
    tangents = streams['TANGENT'].copy()
    normals[active] = Rotate(normal[active]).astype('f4')
    rotated = Rotate(tangents[active, :3].astype(float))
    newNormals = normals[active].astype(float)
    tangents[active, :3] = Unit(rotated - newNormals*(rotated*newNormals).sum(1)[:, None]).astype('f4')
    return {**fitted, 'NORMAL':normals, 'TANGENT':tangents}


def RoundEnd(streams, indices):
    opposite = ReviewProjection(*OPPOSITE_REVIEW)
    above = ReviewProjection(*ABOVE_REVIEW)
    basisPoints = np.eye(3)
    zero = np.zeros((3, 3))
    sideBasis = opposite(basisPoints) - opposite(zero)
    aboveBasis = above(basisPoints) - above(zero)
    # Screen-space adjustment along the side curve, with the transverse
    # silhouette held by the overhead review view.
    axes = np.column_stack((sideBasis, aboveBasis[:, 0]))
    fromReview = np.linalg.inv(axes)

    def Shape(points):
        u, v = opposite(points).T
        height = v-(385.+.28*(u-710.))
        end = Smoothstep(691., 786., u)*(1.-Smoothstep(811., 847., u))
        flank = Smoothstep(.0133, .0180, -points[:, 0])
        band = 1.-Smoothstep(22., 45., np.abs(height))
        outward = 10.+4.*(1.-Smoothstep(3., 23., np.abs(height)))
        vertical = np.clip(.58*height, -8., 14.)+3.
        requested = np.column_stack((outward, vertical, np.zeros(len(points))))
        return points + (end*flank*band)[:, None]*(requested @ fromReview)

    fitted, moved = FitSurfaceFrames(streams, indices, Shape, (0, 2, 1))
    return CarrySurfaceFrames(streams, fitted, indices.reshape(-1, 3)), moved


def FinishRelief(streams, indices):
    rounded, moved = RoundEnd(streams, indices)
    faces = indices.reshape(-1, 3)
    points = rounded['POSITION'].astype(float)
    project = ReviewProjection(*OPPOSITE_REVIEW)

    def Shoulder(samples):
        u, v = project(samples).T
        height = v-(381.+.285*(u-704.))
        rise = Smoothstep(731., 746., u)*(1.-Smoothstep(789., 815., u))
        shoulder = 1.-Smoothstep(16., 29., np.abs(height))
        exterior = Smoothstep(.0133, .0174, -samples[:, 0])
        fitted = samples.copy()
        fitted[:, 0] -= .00128*(exterior*rise*shoulder)
        return fitted

    leaders, groups, keys, counts = EdgeData(points, faces)
    a, b = points[leaders[keys]].transpose(1, 0, 2)
    middle = (a+b)*.5
    error = np.linalg.norm(Shoulder(middle)-(Shoulder(a)+Shoulder(b))*.5, axis=1)
    u, v = project(middle).T
    length = np.linalg.norm(project(a)-project(b), axis=1)
    visible = (u>708) & (u<787) & (v>340) & (v<433) & (middle[:, 0]<-.012)
    scores = np.where(visible & (length>4.) & (error>4.e-6) & (counts==2), np.sqrt(length)*error, 0.)
    chosen = ChooseEdges(scores, counts, SHOULDER_BUDGET)
    edits = {tuple(keys[i]):(middle[i], np.zeros(3)) for i in chosen}
    divided, triangles = Subdivide(rounded, faces, groups, edits)
    fitted, shoulderMoved = FitSurfaceFrames(divided, triangles.ravel(), Shoulder, (0,))
    return CarrySurfaceFrames(divided, fitted, triangles), triangles.ravel(), moved, shoulderMoved


def ApplyCoverSculpt(streams, indices):
    """Apply the reviewed exterior shape key on the subdivided game cover."""
    positions = streams['POSITION']
    faces = indices.reshape(-1, 3)
    with np.load(Path(__file__).with_name('Data_HanYangRearCoverSculpt.npz'), allow_pickle=False) as sculpt:
        assert sha256(positions.tobytes()+indices.tobytes()).hexdigest() == str(sculpt['baseSha256'])
        selected, offsets = sculpt['vertices'], sculpt['offsets']
        assert len(np.unique(selected)) == len(selected) and offsets.shape == (len(selected), 3)
        fitted = positions.copy()
        fitted[selected] += offsets
    before, after = (FaceNormals(points.astype(float), faces) for points in (positions, fitted))
    active = np.linalg.norm(before, axis=1) > 1.e-12
    assert np.all(np.einsum('ij,ij->i', before[active], after[active]) > 0), 'Reversed exterior face'
    return CarrySurfaceFrames(streams, {**streams, 'POSITION':fitted}, faces), len(selected)


def Main(source, output, scans):
    assert source.resolve() != output.resolve()
    baseline = sha256((source/MODEL).read_bytes()).hexdigest()
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    assert baseline == BASE_SHA256 == report['gameSha256'] and report['exteriorFinish']['version'] == BASE
    doc, blocks = ReadAsset(source/MODEL)
    nodes = [node for node in doc['nodes'] if node['name'] in (TAIL, STOCK)]
    parts = {node['name']:(node, slot, streams, indices) for node, slot, streams, indices in PartStreams(doc, blocks, nodes)}
    wood, woodSlot, woodStreams, woodIndices = parts[STOCK]
    fittedWood, woodMoved = FinishWood(woodStreams, woodIndices)
    StoreStreams(doc, blocks, wood, fittedWood, woodIndices, woodStreams)
    cover, _, streams, indices = parts[TAIL]
    fitted, refinedIndices, endMoved, shoulderMoved = FinishRelief(streams, indices)
    fitted, sculpted = ApplyCoverSculpt(fitted, refinedIndices)
    added = (refinedIndices.size-indices.size)//3
    WritePart(doc, blocks, cover, fitted, refinedIndices)
    next(part for part in report['parts'] if part['part'] == TAIL)['gameTriangles'] += added
    report['triangles'] += added
    assert report['triangles'] <= report['exteriorFinish']['triangleLimit']

    grain = BakeStock(doc, blocks, wood, woodSlot, fittedWood, woodIndices, report, scans)
    description = 'R88 photo-guided static cover and longitudinal walnut grain at the rear crest'
    report['exteriorFinish'].update(version=VERSION, rearContactFinish={
        'baseSha256':baseline, 'woodSamplesMoved':woodMoved, 'endSamplesMoved':endMoved,
        'shoulderSamplesMoved':shoulderMoved, 'shoulderTrianglesAdded':added,
        'sculptedCoverVertices':sculpted, 'stockGrain':grain,
    })
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
    doc['asset']['extras'].update(materialMatch=VERSION, rebake=description, gameTriangles=report['triangles'])
    output.mkdir(parents=True, exist_ok=True)
    WriteGlb(output/MODEL, doc, blocks)
    report['gameSha256'] = sha256((output/MODEL).read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report, indent=2)+'\n', encoding='utf8', newline='\n')
    print(VERSION, report['triangles'], report['gameSha256'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Verified R87 asset directory')
    parser.add_argument('output', type=Path, help='Staging directory')
    parser.add_argument('--scans', required=True, type=Path, help='Verified SurfaceScans directory')
    arguments = parser.parse_args()
    Main(arguments.source, arguments.output, arguments.scans)
