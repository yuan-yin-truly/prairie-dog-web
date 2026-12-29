// Lets a browser make a shader only when something is drawn with it, and lets the game go on in the meantime.
//
// Godot has four versions of every shader made before it draws anything, hardly ever needs one of them, and waits for each. On an iPhone that is no trouble, because
// they are made beforehand. A browser makes them on the spot, and so everything stood still for up to two seconds whenever something new came along.
// So this stands between Godot and the browser. It says at once that a shader is ready, and only has it made when it is used. Until then nothing is drawn with it:
// something new in the world is there a moment later, and nothing else waits. Without this file the game looks the same, but it stands still again.
//
// It knows how Godot 4.7 goes about it: it links a shader, takes it up once to say which picture is where, and only draws with it another time, if ever.
(() => {
	if (!window.WebGL2RenderingContext) return;
	const gl = WebGL2RenderingContext.prototype;
	const browser = {}; // What the browser itself does.
	for (const [name, what] of Object.entries(Object.getOwnPropertyDescriptors(gl))) {
		if (typeof what.value === "function") browser[name] = what.value;
	}
	const COMPILED = 0x8B81, LINKED = 0x8B82, HOW_MANY = 0x8B86, READY = 0x91B1, NOWHERE = 0xFFFFFFFF;
	const ASK_AGAIN = -1; // Godot's script remembers where every value goes. But after a number like this, it asks again the next time.

	let told = null; // Godot is saying which picture is where, for this shader. It isn't made yet, so all of that is written down.
	let taken = null; // Godot has taken this one up again. That doesn't always mean that something comes of it.
	let missing = null; // This one is being made, and until then nothing is drawn with it.
	let asked = ""; // The last value that Godot asked about.
	let picture = 0; // The number of this picture, and of the last one with something missing.
	let incomplete = -9;
	let at_once; // Firefox and old browsers don't say when a shader is ready. There everything waits, but only for what is really used.
	const things = new Map();
	(function next() { picture++; requestAnimationFrame(next); })();

	// The game asks for this, and says window.nobodyLooks while it waits behind a page. See all_there in scripts/phone.gd.
	window.somethingIsMissing = () => incomplete > picture - 3;

	gl.shaderSource = function (shader, text) { shader.text = text; };
	gl.compileShader = function () {};
	gl.getShaderParameter = function (shader, what) { return shader.text && what === COMPILED ? true : browser.getShaderParameter.call(this, shader, what); };
	gl.attachShader = function (program, shader) {
		(program.parts ??= []).push(shader);
		browser.attachShader.call(this, program, shader);
	};
	gl.linkProgram = function (program) {
		const values = values_of(program);
		if (values) program.waits = { values, blocks: [], notes: [], known: false, begun: false };
		else begin(this, program);
	};
	gl.getProgramParameter = function (program, what) {
		if (program.waits && what === LINKED) return true;
		if (program.waits && what === HOW_MANY) return program.waits.values.length;
		return browser.getProgramParameter.call(this, program, what);
	};
	gl.getActiveUniform = function (program, i) { return program.waits ? program.waits.values[i] : browser.getActiveUniform.call(this, program, i); };
	gl.getUniformLocation = function (program, name) {
		asked = name;
		if (program === taken) is_there(this);
		return program.waits ? ASK_AGAIN : browser.getUniformLocation.call(this, program, name);
	};
	gl.getAttribLocation = function (program, name) { // Godot never asks. The script around it does, for a shader of its own, and that one has to be there.
		if (program.waits) begin(this, program);
		program.waits = null;
		return browser.getAttribLocation.call(this, program, name);
	};
	gl.getUniformBlockIndex = function (program, name) { return program.waits ? program.waits.blocks.push(name) - 1 : browser.getUniformBlockIndex.call(this, program, name); };
	gl.uniformBlockBinding = function (program, block, number) {
		if (!program.waits) return browser.uniformBlockBinding.call(this, program, block, number);
		const name = program.waits.blocks[block];
		program.waits.notes.push(gl => {
			const there = browser.getUniformBlockIndex.call(gl, program, name);
			if (there !== NOWHERE) browser.uniformBlockBinding.call(gl, program, there, number);
		});
	};

	gl.useProgram = function (program) {
		told = taken = missing = null;
		const waits = program?.waits;
		if (waits && !waits.known) {
			waits.known = true;
			told = program;
		} else if (waits) {
			taken = program;
		} else {
			if (program?.thing) program.thing.seen = picture;
			browser.useProgram.call(this, program);
		}
	};

	// Something is about to be done with the shader that Godot has taken up. This says whether it can.
	function is_there(gl) {
		const program = told || taken;
		if (program) {
			if (!program.waits.begun) begin(gl, program);
			if (program === taken && can_be_late(gl, program)) { // One that is still told would be a surprise, so then it is made here and now.
				missing = program;
				incomplete = picture;
			} else {
				finish(gl, program);
			}
			told = taken = null;
		}
		return !missing;
	}

	function begin(gl, program) {
		if (program.waits) {
			program.waits.begun = true;
			program.thing = thing_of(program);
		}
		for (const shader of program.parts) {
			browser.shaderSource.call(gl, shader, shader.text);
			browser.compileShader.call(gl, shader);
			shader.text = null;
		}
		browser.linkProgram.call(gl, program);
	}

	// Only things in the world can. The same thing in another light has another shader: if it was in the last picture, it can't just go, so then everything waits.
	function can_be_late(gl, program) {
		at_once ??= !gl.getExtension("KHR_parallel_shader_compile");
		if (!program.thing || at_once || program.thing.seen >= picture - 1 && !window.nobodyLooks) return false;
		return !browser.getProgramParameter.call(gl, program, READY);
	}

	function finish(gl, program) {
		if (!browser.getProgramParameter.call(gl, program, LINKED)) {
			console.error("SHADER ERROR:", browser.getProgramInfoLog.call(gl, program), ...program.parts.map(shader => browser.getShaderInfoLog.call(gl, shader)));
		}
		const notes = program.waits.notes;
		program.waits = null;
		if (program.thing) program.thing.seen = picture;
		browser.useProgram.call(gl, program);
		for (const note of notes) note(gl);
	}

	// All values a shader could have, from its text. Those it has no use for do no harm. Nothing at all if the text says it in a way that isn't clear.
	function values_of(program) {
		const values = new Map();
		for (const { text } of program.parts) {
			for (const [, many, name, more] of text.matchAll(/^[ \t]*uniform\s+(?:(?:lowp|mediump|highp)\s+)?\w+(?:\[(\w+)\])?\s+(\w+)\s*(?:\[\s*(\w+)\s*\])?\s*;/gm)) {
				const size = many ?? more;
				const number = size === undefined ? 1 : parseInt(size) || parseInt(text.match(`#define\\s+${size}\\s+(\\d+)`)?.[1]);
				if (!number) return null;
				values.set(name, { name: size === undefined ? name : name + "[0]", size: number, type: 0 });
			}
		}
		return [...values.values()];
	}

	// Two shaders are for the same thing if only the light is different.
	function thing_of(program) {
		const text = program.parts.map(shader => shader.text).join("");
		if (!text.includes("SceneDataBlock")) return null; // A page, the sky, or something that only Godot knows about.
		const name = text.replace(/^#define (DISABLE_\w+|APPLY_TONEMAPPING)\n/gm, "").length + " " + program.waits.values.map(value => value.name);
		if (!things.has(name)) things.set(name, { seen: -9 });
		return things.get(name);
	}

	for (const name in browser) {
		if (/^uniform(Matrix)?\d/.test(name)) {
			const which_picture = /^uniform1iv?$/.test(name);
			gl[name] = function (where, ...what) {
				if (told && which_picture) {
					const program = told, value = asked;
					if (typeof what[0] === "object") what = [what[0].slice(what[1], what[1] + what[2])]; // It is only there right now.
					told.waits.notes.push(gl => browser[name].call(gl, browser.getUniformLocation.call(gl, program, value), ...what));
					return;
				}
				const surprise = told;
				if (!is_there(this)) return;
				if (surprise) where = browser.getUniformLocation.call(this, surprise, asked);
				browser[name].call(this, where, ...what);
			};
		} else if (/^(draw(Arrays|Elements|RangeElements)|beginTransformFeedback)/.test(name)) {
			gl[name] = function (...what) {
				if (is_there(this)) browser[name].apply(this, what);
			};
		}
	}
})();
