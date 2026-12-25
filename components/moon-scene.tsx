"use client";

import { Canvas, useLoader, useThree } from "@react-three/fiber";
import { Suspense, useLayoutEffect, useRef, useState } from "react";
import {
  type DirectionalLight,
  Matrix4,
  type Mesh,
  type PerspectiveCamera,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
} from "three";

import { ErrorBoundary } from "@/components/error-boundary";
import type { MoonSolution } from "@/lib/astro";
import { TEXTURES } from "@/lib/textures";

/**
 * Lunar body frame -> sphere geometry frame.
 *
 * three's SphereGeometry puts u=0 at -X and increases u as a positive rotation
 * about +Y, and its uv.y=1 (the image's top row, with the default flipY) sits at
 * +Y. So for a north-up equirectangular map, lunar north lands on +Y and
 * selenographic longitude runs eastward with u.
 *
 * Which longitude sits at u=0 depends on the map product. This one is centred on
 * 0 degrees, i.e. lon 0 is at u=0.5 -> geometry +X. Calibrated from the image
 * rather than by eye: Mare Crisium (17N, 59E) is the isolated dark patch at
 * u=0.667, which puts lon 0 at u=0.503. Cross-checks: the far side brightness
 * peak falls at u=0.99 (180 degrees) and the western mare boundary at u=0.29
 * (Oceanus Procellarum, about 77W).
 *
 * Columns are the geometry axes expressed in body coordinates.
 */
const TEXTURE_FIX = new Matrix4().makeBasis(
  new Vector3(1, 0, 0),
  new Vector3(0, 0, 1),
  new Vector3(0, -1, 0)
);

/** Radiance is albedo/PI * intensity * N.L, so PI puts the sub-solar point at
    exactly the albedo map's value. */
const SUN_INTENSITY = Math.PI;
const LIGHT_DISTANCE = 100;

/**
 * Lunar diffuse BRDF: Lommel-Seeliger in place of Lambert.
 *
 * Regolith is retroreflective — loose, mutually shadowing grains scatter light
 * back toward its source — so radiance goes as mu0 / (mu0 + mu) rather than as
 * mu0 alone. The difference is the whole appearance of a full moon. With
 * Lambert the sun sits behind the viewer, mu0 becomes the cosine of the angle
 * from disk centre, and the limb falls to black: a shaded ball. Lommel-Seeliger
 * has mu ~ mu0 at full phase, the mu0 cancels, and the disk goes uniformly
 * bright right out to the silhouette, which is what the moon actually does.
 * There is no special case for full moon; it falls out of the ratio.
 *
 * three accumulates `directDiffuse` as mu0 * albedo / PI, so dividing by
 * (mu0 + mu) is the entire correction.
 *
 * Two corrections follow the ratio.
 *
 * The first is a gate on the smooth sphere's own normal. Relief comes from a
 * normal map, so past the terminator some facets still tilt toward the sun even
 * though the ground around them is in shadow. Near the limb mu is almost zero,
 * the ratio leaps to 1, and those facets showed as white specks on the night
 * side. The edge fades out 4.6 degrees past the terminator, about as far as the
 * moon's tallest peaks really do catch the sun.
 *
 * The second is exposure. The bare ratio puts a full moon at half the map's
 * value, a dull grey. Scaling it up would clip the bright highlands, and the
 * canvas is `flat` with no tone mapping to catch that, so roll off toward white
 * instead.
 *
 * Specular is dropped: regolith has no gloss at all.
 *
 * Only direct light is touched, so the ambient earthshine below keeps its own
 * geometry rather than inheriting the sun's phase angle. This assumes the
 * scene's one and only direct light is the sun; a second one would need the
 * correction applied per light instead.
 */
const LUNAR_BRDF = `
#if NUM_DIR_LIGHTS > 0
	{
		vec3 sunDir = directionalLights[ 0 ].direction;
		float mu0 = max( dot( geometryNormal, sunDir ), 0.0 );
		float mu = max( dot( geometryNormal, geometryViewDir ), 0.0 );
		// mu0 <= mu0 + mu, so the result is bounded by 1. The epsilon only keeps
		// the exact silhouette, where both cosines vanish, out of 0 / 0.
		vec3 sunlit = reflectedLight.directDiffuse / max( mu0 + mu, 1e-4 );
		sunlit *= smoothstep( -0.08, 0.02, dot( normalize( vNormal ), sunDir ) );
		reflectedLight.directDiffuse = 1.0 - exp( -1.5 * sunlit );
		reflectedLight.directSpecular = vec3( 0.0 );
	}
#endif
#include <lights_fragment_end>
`;

/** Shared by the textured moon and its fallback, so the disk does not change
    brightness the moment the surface maps land. */
function applyLunarBrdf(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <lights_fragment_end>",
    LUNAR_BRDF
  );
}

/** Framing for a viewport at least as wide as it is tall. */
const CAMERA_Z = 5.5;
/** Disk radius as a share of the half-extent of the narrower axis. */
const DISK_FILL = 0.8;

/**
 * The fov is vertical, so on a phone held upright the disk grows with the
 * height until it is all but touching both edges: 92 percent of the width at
 * 390x844. Backing the camera off restores the margin.
 *
 * Only viewports taller than they are wide move. min(1, aspect) makes the
 * required distance fall below CAMERA_Z everywhere else, so a laptop keeps the
 * hand-tuned framing exactly.
 */
function FitCamera() {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);

  useLayoutEffect(() => {
    const halfFov = (camera.fov * Math.PI) / 360;
    const aspect = size.width / size.height;
    // oxlint-disable-next-line react/immutability -- three objects are mutable by design
    camera.position.z = Math.max(
      CAMERA_Z,
      1 / (DISK_FILL * Math.tan(halfFov) * Math.min(1, aspect))
    );
    // Only the position changes, so the projection matrix still holds; r3f
    // rewrites it on resize. The frameloop is on demand, so ask for a frame.
    invalidate();
  }, [camera, size, invalidate]);

  return null;
}

function Lighting({ sol }: { sol: MoonSolution }) {
  const light = useRef<DirectionalLight>(null);
  const { invalidate } = useThree();

  useLayoutEffect(() => {
    if (!light.current) {
      return;
    }
    const [x, y, z] = sol.sunDir;
    light.current.position.set(
      x * LIGHT_DISTANCE,
      y * LIGHT_DISTANCE,
      z * LIGHT_DISTANCE
    );
    light.current.target.position.set(0, 0, 0);
    light.current.target.updateMatrixWorld();
    invalidate();
  }, [sol, invalidate]);

  return (
    <>
      {/* Earthshine. Earth's lit fraction seen from the moon is the complement
          of the moon's phase, so this is brightest at new moon and gone at full,
          which is exactly when you can and cannot see it. */}
      <ambientLight intensity={0.025 * (1 - sol.illumFraction)} />
      <directionalLight intensity={SUN_INTENSITY} ref={light} />
    </>
  );
}

function useOrientation(sol: MoonSolution) {
  const mesh = useRef<Mesh>(null);
  const { invalidate } = useThree();

  useLayoutEffect(() => {
    if (!mesh.current) {
      return;
    }
    const { x, y, z } = sol.bodyAxes;
    const sceneFromBody = new Matrix4().makeBasis(
      new Vector3(...x),
      new Vector3(...y),
      new Vector3(...z)
    );
    mesh.current.quaternion.setFromRotationMatrix(
      sceneFromBody.multiply(TEXTURE_FIX)
    );
    invalidate();
  }, [sol, invalidate]);

  return mesh;
}

/** Shown while the surface maps download. Untextured, but lit from the correct
    direction, so the phase is readable in the first frame. */
function PlainMoon({ sol }: { sol: MoonSolution }) {
  const mesh = useOrientation(sol);
  return (
    <mesh ref={mesh}>
      <sphereGeometry args={[1, 64, 64]} />
      <meshStandardMaterial
        color="#8b8b88"
        metalness={0}
        onBeforeCompile={applyLunarBrdf}
        roughness={1}
      />
    </mesh>
  );
}

function TexturedMoon({ sol }: { sol: MoonSolution }) {
  const mesh = useOrientation(sol);
  const anisotropy = useThree((s) => s.gl.capabilities.getMaxAnisotropy());
  const [color, normal] = useLoader(TextureLoader, [
    TEXTURES.color,
    TEXTURES.normal,
  ]);

  return (
    <mesh ref={mesh}>
      {/* 128 segments: silhouette error is 3e-4 of the radius, sub-pixel at any
          size this renders. Relief comes from the normal map, not geometry. */}
      <sphereGeometry args={[1, 128, 128]} />
      {/* The normal map is data and stays linear, which is three's default. */}
      <meshStandardMaterial
        map={color}
        map-anisotropy={anisotropy}
        map-colorSpace={SRGBColorSpace}
        metalness={0}
        normalMap={normal}
        normalMap-anisotropy={anisotropy}
        onBeforeCompile={applyLunarBrdf}
        roughness={1}
      />
    </mesh>
  );
}

/** r3f creates the renderer outside React, so a missing WebGL never reaches an
    error boundary: the stage just stays empty. Ask before mounting instead. */
function hasWebGL(): boolean {
  const context = document.createElement("canvas").getContext("webgl2");
  // Browsers cap live contexts, so hand the probe's straight back.
  context?.getExtension("WEBGL_lose_context")?.loseContext();
  return context !== null;
}

export default function MoonScene({ sol }: { sol: MoonSolution }) {
  // oxlint-disable-next-line react/hook-use-state -- asked once, never set
  const [supported] = useState(hasWebGL);
  if (!supported) {
    return (
      <p className="px-gutter text-muted-foreground grid h-full place-items-center text-center">
        The 3D view needs WebGL, which this browser has turned off.
      </p>
    );
  }
  const plain = <PlainMoon sol={sol} />;
  return (
    <Canvas
      // 5.5 units back at 35 degrees leaves the disk clear of the console on a
      // laptop viewport, with black around it. FitCamera holds that margin on
      // taller-than-wide viewports, where the vertical fov would crop the disk.
      camera={{ fov: 35, position: [0, 0, CAMERA_Z] }}
      // `flat` disables ACES tone mapping, which crushes the midtones of a
      // single-light matte surface. Nothing here has any HDR range to map.
      // Three device pixels per CSS pixel on an iPhone. Affordable because a
      // frame is only drawn when the solution changes.
      dpr={[1, 3]}
      flat
      // Nothing animates: the light only moves when the solution changes.
      frameloop="demand"
      gl={{ alpha: true, antialias: true }}
      // Phones drop the context of a backgrounded tab. three rebuilds itself when
      // it returns, but on demand nothing would ever ask for that first frame.
      onCreated={({ gl, invalidate }) => {
        gl.domElement.addEventListener("webglcontextrestored", () =>
          invalidate()
        );
      }}
    >
      <FitCamera />
      <Lighting sol={sol} />
      {/* A map that fails to download costs the surface detail, not the page. */}
      <ErrorBoundary fallback={plain}>
        <Suspense fallback={plain}>
          <TexturedMoon sol={sol} />
        </Suspense>
      </ErrorBoundary>
    </Canvas>
  );
}
