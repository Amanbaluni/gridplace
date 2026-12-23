import ArtTile from "../ArtTile.jsx";

// Everything that lives inside the zoomed board: one element per art, the scrim that dims all but
// the art in single-art view (one element that fades, instead of fading every tile), and the ghost
// that shows where a dragged art will land.
//
// The ghost is always mounted and hidden while idle, because DragSession moves it imperatively: a
// drag must not re-render React to show its landing spot.
export default function TileLayer({ arts, tracked, changedIds, flash, showChanges, selectedId, register, ghost, view }) {
  return (
    <>
      {arts.map((art) => (
        <ArtTile
          key={art._id}
          art={art}
          tracked={tracked.has(art._id)}
          changed={!!changedIds?.has(art._id)}
          flashKey={flash?.id === art._id ? flash.n : 0}
          showChanges={showChanges}
          selected={selectedId === art._id}
          register={register}
          view={view}
        />
      ))}
      <div className="focus-scrim" />
      <div className="art-ghost" ref={ghost} hidden />
    </>
  );
}
