<?php

namespace Kirbycode\MediaHub\Fields;

// Guard against double-definition when plugin is loaded multiple times
if (!class_exists(MediaHubPickerFieldBase::class, false)) {
    if (class_exists('Kirby\\Form\\Field\\ValueField')) {
        // Kirby 6+
        abstract class MediaHubPickerFieldBase extends \Kirby\Form\Field\ValueField {
            use \Kirby\Form\Mixin\Label;
            use \Kirby\Form\Mixin\Help;
            use \Kirby\Form\Mixin\Disabled;
            use \Kirby\Form\Mixin\Required;
        }
    } else {
        // Kirby 4/5
        abstract class MediaHubPickerFieldBase extends \Kirby\Form\FieldClass {}
    }
}
