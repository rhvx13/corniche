# Corniche Vehicle Starter Pack

This ZIP contains 10 lightweight, generic low-poly GLB prototype vehicles for testing the vehicle-import pipeline in Corniche.

## Included
- Dacia Logan-inspired generic sedan (not an official or exact Dacia model)
- Classic 1970s sedan
- Modern sports coupe
- JDM compact hatchback
- Luxury executive sedan
- SUV
- Classic muscle car
- Pickup truck
- Small city hatchback
- Vintage coupe

## Important
These are simple prototype meshes created for integration and performance testing. They are NOT photorealistic, exact replicas, or manufacturer-authorized models. The Dacia Logan entry is only a generic sedan silhouette inspired by that vehicle category.

## Technical
- Format: GLB (one file per vehicle)
- Units: meters
- Origin: approximately centered on the vehicle
- Orientation: vehicle length along X, width along Y, height along Z
- Wheels are part of the mesh; they are not yet separate animated wheel rigs.
- Vehicle physics, wheel steering, collision boxes, and multiplayer state must be connected by the game developer.

## Suggested integration
1. Upload the ZIP to the project and extract it.
2. Put the `models/` folder under `public/assets/vehicles/` (or the asset folder requested by the project).
3. Read `vehicles.json` to populate a vehicle catalogue.
4. Load each GLB using Three.js `GLTFLoader`.
5. Normalize scale/orientation and test collisions before replacing any existing procedural vehicle.
6. Keep the current procedural vehicle as fallback.

## Suggested message for the coding agent
Import the GLB files from `public/assets/vehicles/models/` using Three.js GLTFLoader. Use `vehicles.json` as the catalogue. Treat these as prototype visual meshes only: keep existing driving physics and multiplayer synchronization unchanged, create suitable collision bounds, and retain the procedural vehicle fallback. Do not claim these are realistic production car models. Test mobile performance before enabling all vehicles.
