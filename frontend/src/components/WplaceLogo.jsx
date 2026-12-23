import wplaceGlobe from "./icons/wplace-globe.png";

// The wplace globe logo (app mark): raster, identical in every skin by design.
export default function WplaceLogo({ className = "size-7" }) {
  return <img className={className} src={wplaceGlobe} alt="" aria-hidden="true" draggable={false} />;
}
